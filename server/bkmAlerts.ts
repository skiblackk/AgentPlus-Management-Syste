import { createHash, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { desc, eq, like } from "drizzle-orm";
import { businessNotifications, workspaces } from "../drizzle/schema";
import { getDb } from "./db";

/**
 * BKM → AgentPlus alerts.
 *
 * BKM watches itself and calls this endpoint when something goes wrong: a
 * failing health probe, a request returning 5xx, a background job that did not
 * finish. The alert is written into the workspace notification inbox, so it
 * appears in the bell an owner already reads — no new screen, no new app to
 * remember to open.
 *
 * Authentication is a shared secret in an `x-bkm-signature` header:
 *   hex(sha256(`${BKM_ALERT_SECRET}:${rawBody}`))
 * The body is compared, not just the header, so a captured header cannot be
 * replayed against a different payload.
 */

const SHARED_WORKSPACE_KEY = "agentsplus-shared-workspace";
const DEFAULT_BKM_URL = "https://bkm-livid.vercel.app";
const recent = new Map<string, number>();
const inFlight = new Set<string>();
const DEDUPE_WINDOW_MS = 10 * 60 * 1000;

function secret() {
  return process.env.BKM_ALERT_SECRET || "";
}

export function signatureFor(secretValue: string, body: string) {
  return createHash("sha256").update(`${secretValue}:${body}`).digest("hex");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

type AlertPayload = {
  source?: string;
  event?: string;
  severity?: "info" | "warning" | "critical";
  title?: string;
  message?: string;
  fingerprint?: string;
  occurredAt?: string;
  details?: Record<string, unknown>;
};

type Severity = "info" | "warning" | "critical";

const SEVERITY_KIND: Record<Severity, string> = {
  info: "bkm_alert",
  warning: "bkm_alert_warning",
  critical: "bkm_alert_critical",
};

function clean(value: unknown, max: number) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

type Db = Awaited<ReturnType<typeof getDb>>;

async function ensureSharedWorkspace(db: NonNullable<Db>): Promise<number> {
  await db
    .insert(workspaces)
    .values({ stableKey: SHARED_WORKSPACE_KEY, name: "Agentsplus", websiteUrl: "" })
    .onDuplicateKeyUpdate({ set: { stableKey: SHARED_WORKSPACE_KEY } });
  const [workspace] = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.stableKey, SHARED_WORKSPACE_KEY))
    .limit(1);
  if (!workspace) throw new Error("Shared workspace could not be resolved");
  return workspace.id;
}

export function registerBkmAlertRoutes(app: Express) {
  /**
   * Receive one alert. BKM retries a failed send at most twice, so this answers
   * 2xx as soon as the alert is stored; a duplicate fingerprint inside the
   * window is acknowledged and ignored rather than ringing the bell twice.
   */
  app.post("/api/bkm/alerts", async (req: Request, res: Response) => {
    const expected = secret();
    if (!expected) return res.status(503).json({ error: "BKM_ALERT_SECRET is not configured on AgentPlus" });

    const raw =
      (req as Request & { rawBody?: string }).rawBody ??
      (typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {}));
    const supplied = String(req.header("x-bkm-signature") || "").trim().toLowerCase();
    if (!supplied || !safeEqual(supplied, signatureFor(expected, raw))) {
      return res.status(401).json({ error: "Invalid signature" });
    }

    let payload: AlertPayload;
    try {
      payload = (typeof req.body === "string" ? JSON.parse(req.body) : req.body) as AlertPayload;
    } catch {
      return res.status(400).json({ error: "Body must be JSON" });
    }
    if (!payload || typeof payload !== "object") return res.status(400).json({ error: "Body must be a JSON object" });

    const severity: Severity = payload.severity === "critical" ? "critical" : payload.severity === "warning" ? "warning" : "info";
    const title = clean(payload.title, 200) || "BKM alert";
    const message = clean(payload.message, 500);
    const fingerprint = clean(payload.fingerprint ?? title, 120) || title;

    const key = `${fingerprint}:${severity}`;
    const last = recent.get(key) ?? 0;
    if (Date.now() - last < DEDUPE_WINDOW_MS || inFlight.has(key)) {
      return res.status(202).json({ accepted: true, duplicate: true });
    }
    inFlight.add(key);

    try {
      const db = await getDb();
      if (!db) return res.status(503).json({ error: "Database is not available" });

      // This deployment runs a single shared workspace. Resolve it the same way
      // the rest of the app does, and create it if the team has not signed in
      // yet — an alert must never be lost because of a missing row.
      const workspaceId = await ensureSharedWorkspace(db);

      const body = [
        message,
        payload.event ? `Event: ${clean(payload.event, 80)}` : "",
        payload.occurredAt ? `At: ${clean(payload.occurredAt, 40)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");

      await db.insert(businessNotifications).values({
        workspaceId,
        kind: SEVERITY_KIND[severity],
        title,
        body: body.slice(0, 500),
        link: clean(process.env.BKM_PUBLIC_URL ?? DEFAULT_BKM_URL, 200),
      });

      recent.set(key, Date.now());
      if (recent.size > 500) {
        const oldest = [...recent.entries()].sort((a, b) => a[1] - b[1]).slice(0, 100);
        for (const [oldKey] of oldest) recent.delete(oldKey);
      }

      return res.status(201).json({ accepted: true, severity, workspaceId });
    } catch (error) {
      console.error("[BKM] Could not store alert", error);
      return res.status(500).json({ error: "Could not store alert" });
    } finally {
      inFlight.delete(key);
    }
  });

  /** A read-back so the connection can be proven without sending a real alert. */
  app.get("/api/bkm/alerts", async (req: Request, res: Response) => {
    if (!secret()) return res.status(503).json({ error: "BKM_ALERT_SECRET is not configured on AgentPlus" });
    const token = String(req.header("x-bkm-status") || "").trim().toLowerCase();
    if (!token || !safeEqual(token, createHash("sha256").update(`status:${secret()}`).digest("hex"))) {
      return res.status(401).json({ error: "Invalid status key" });
    }
    const db = await getDb();
    if (!db) return res.status(503).json({ error: "Database is not available" });
    try {
      const rows = await db
        .select({
          id: businessNotifications.id,
          kind: businessNotifications.kind,
          title: businessNotifications.title,
          createdAt: businessNotifications.createdAt,
        })
        .from(businessNotifications)
        .where(like(businessNotifications.kind, "bkm_alert%"))
        .orderBy(desc(businessNotifications.id))
        .limit(10);
      return res.json({ ok: true, configured: true, count: rows.length, recent: rows });
    } catch (error) {
      console.error("[BKM] Status read failed", error);
      return res.status(500).json({ error: "Could not read alerts" });
    }
  });
}
