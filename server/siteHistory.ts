import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { siteConnections, siteHistory, workspaceMembers } from "../drizzle/schema";
import { effectiveAccess, has } from "./access";
import { protectedProcedure, router } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { ensureWorkspace } from "./workspace";

/**
 * Public site admin history.
 *
 * agentsplus.online keeps its own admin area, protected by a password that the
 * site exchanges for a 30-day session token. An owner or admin enters that
 * password here once; the token is sealed with SESSION_SECRET and never leaves
 * the server. The site's visitors, orders and notifications are then copied into
 * this workspace so the history stays readable even when the site is offline.
 */

const DEFAULT_SITE_URL = "https://agentsplus.online";
const TIMEOUT_MS = 10_000;
const MAX_ROWS = 120;

export function siteBaseUrl(): string {
  return (process.env.AGENTPLUS_SITE_URL?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, "");
}

export type SiteHistoryRow = {
  kind: "visitor" | "order" | "notification";
  externalId: string;
  title: string;
  detail: string | null;
  status: string | null;
  country: string | null;
  occurredAt: Date;
};

type Db = Awaited<ReturnType<typeof ensureWorkspace>>["db"];

/* ------------------------------------------------------------------ */
/* The saved site session                                              */
/* ------------------------------------------------------------------ */

function secretKey(): Buffer {
  const secret = process.env.SESSION_SECRET ?? "";
  if (!secret) throw new Error("This deployment has no SESSION_SECRET, so the public site session cannot be stored safely.");
  return createHash("sha256").update(secret).digest();
}

function sealToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", secretKey(), iv);
  const data = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString("base64url")).join(".");
}

function openToken(stored: string): string {
  const [ivPart, tagPart, dataPart] = stored.split(".");
  if (!ivPart || !tagPart || !dataPart) throw new Error("The saved public site session is not readable. Connect again.");
  const decipher = createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(tagPart, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataPart, "base64url")), decipher.final()]).toString("utf8");
}

/* ------------------------------------------------------------------ */
/* Reading the public site                                             */
/* ------------------------------------------------------------------ */

async function siteRequest(path: string, init: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${siteBaseUrl()}${path}`, { ...init, signal: controller.signal, cache: "no-store" });
    if (response.status === 401 || response.status === 403) {
      throw new Error("The public site rejected the saved admin session. Connect again with the site admin password.");
    }
    if (!response.ok) throw new Error(`The public site answered ${response.status} for ${path}.`);
    return await response.json().catch(() => null);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error("The public site did not answer within ten seconds.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function authenticate(password: string): Promise<string> {
  const body = (await siteRequest("/api/admin-auth", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ password }),
  })) as { ok?: boolean; token?: string } | null;
  if (!body?.ok || typeof body.token !== "string" || !body.token) {
    throw new Error("The public site did not accept that password.");
  }
  return body.token;
}

function rowsOf(body: unknown, key: string): Record<string, unknown>[] {
  if (!body || typeof body !== "object") return [];
  const value = (body as Record<string, unknown>)[key];
  return Array.isArray(value)
    ? value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
    : [];
}

function readText(row: Record<string, unknown>, keys: string[], max: number): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, max);
    if (typeof value === "number" && Number.isFinite(value)) return String(value).slice(0, max);
  }
  return null;
}

function readDate(row: Record<string, unknown>, keys: string[]): Date {
  for (const key of keys) {
    const value = row[key];
    if (typeof value !== "string" && typeof value !== "number") continue;
    const date = typeof value === "number" ? new Date(value) : new Date(value);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date();
}

/** Keeps one useful line even when the site adds a field this reader does not know yet. */
function fallbackDetail(row: Record<string, unknown>): string | null {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(row)) {
    if (parts.length >= 4) break;
    if (typeof value === "string" && value.trim() && value.length <= 80) parts.push(`${key}: ${value.trim()}`);
  }
  return parts.length ? parts.join(" · ").slice(0, 500) : null;
}

function joinDetail(parts: (string | null)[], row: Record<string, unknown>): string | null {
  const text = parts.filter(Boolean).join(" · ").slice(0, 500);
  return text || fallbackDetail(row);
}

/** Two-letter codes are stored upper-case; anything else is kept as the site sent it. */
function asCountry(value: string | null): string | null {
  if (!value) return null;
  if (/^[a-z]{2}$/i.test(value)) return value.toUpperCase();
  return value.slice(0, 56);
}

function digest(value: string): string {
  return createHash("sha1").update(value).digest("hex").slice(0, 16);
}

function externalId(row: Record<string, unknown>, kind: string, index: number): string {
  const id = readText(row, ["id", "_id", "sessionId", "session_id", "reference", "orderId", "order_id"], 80);
  if (id) return id;
  const label = readText(row, ["email", "title", "subject", "name"], 120) ?? "";
  return `${kind}-${index}-${digest(label + JSON.stringify(row))}`;
}

const VISITOR_KEYS = ["createdAt", "created_at", "visitedAt", "timestamp", "lastSeen", "last_seen"];
const ORDER_KEYS = ["createdAt", "created_at", "createdOn", "date", "updatedAt", "updated_at"];
const NOTICE_KEYS = ["sentAt", "sent_at", "createdAt", "created_at", "date", "timestamp"];

function toRows(bodies: unknown[], error: unknown): { rows: SiteHistoryRow[]; warning: string | null } {
  const [visitorBody, orderBody, noticeBody] = bodies;
  const rows: SiteHistoryRow[] = [];

  rowsOf(visitorBody, "visitors").forEach((row, index) => {
    const country = asCountry(readText(row, ["country", "countryCode", "country_code", "geo_country"], 56));
    const city = readText(row, ["city", "town", "geo_city"], 120);
    rows.push({
      kind: "visitor",
      externalId: externalId(row, "visitor", index),
      title: readText(row, ["name", "email", "visitorName", "sessionId", "session_id"], 120) ?? "Anonymous visitor",
      detail: joinDetail(
        [
          readText(row, ["page", "path", "url", "lastPage"], 200),
          readText(row, ["referrer", "source", "utm_source"], 160),
          readText(row, ["device", "deviceType", "browser"], 60),
          city,
        ],
        row
      ),
      status: readText(row, ["status", "type", "visitorType"], 60),
      country,
      occurredAt: readDate(row, VISITOR_KEYS),
    });
  });

  rowsOf(orderBody, "orders").forEach((row, index) => {
    const id = readText(row, ["id", "orderId", "order_id", "reference"], 80);
    rows.push({
      kind: "order",
      externalId: externalId(row, "order", index),
      title: readText(row, ["customerName", "customer_name", "name", "customerEmail", "email"], 120) ?? `Order ${id ?? index + 1}`,
      detail: joinDetail(
        [
          readText(row, ["service", "package", "subject", "project"], 160),
          readText(row, ["email", "customerEmail", "customer_email", "phone"], 160),
          readText(row, ["company", "website"], 120),
        ],
        row
      ),
      status: readText(row, ["status", "stage", "paymentStatus", "payment_status"], 60),
      country: asCountry(readText(row, ["country", "countryCode", "country_code"], 56)),
      occurredAt: readDate(row, ORDER_KEYS),
    });
  });

  rowsOf(noticeBody, "notifications").forEach((row, index) => {
    rows.push({
      kind: "notification",
      externalId: externalId(row, "notification", index),
      title: readText(row, ["title", "subject", "type", "kind", "event"], 160) ?? "Notification",
      detail: joinDetail(
        [
          readText(row, ["body", "message", "text", "emailSubject", "detail"], 300),
          readText(row, ["to", "recipient", "channel", "email"], 120),
        ],
        row
      ),
      status: readText(row, ["channel", "status", "type"], 60),
      country: asCountry(readText(row, ["country", "countryCode", "country_code"], 56)),
      occurredAt: readDate(row, NOTICE_KEYS),
    });
  });

  rows.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());
  return {
    rows: rows.slice(0, MAX_ROWS * 3),
    warning: error instanceof Error ? error.message : null,
  };
}

async function pullSiteHistory(token: string): Promise<{ rows: SiteHistoryRow[]; warning: string | null }> {
  const headers = { accept: "application/json", authorization: `Bearer ${token}` };
  const responses = await Promise.allSettled([
    siteRequest("/api/visitors", { method: "GET", headers }),
    siteRequest("/api/orders", { method: "GET", headers }),
    siteRequest("/api/notification-history", { method: "GET", headers }),
  ]);
  const bodies = responses.map(result => (result.status === "fulfilled" ? result.value : null));
  const failures = responses.flatMap(result => (result.status === "rejected" ? [result.reason] : []));
  if (failures.length === responses.length) {
    const first = failures[0];
    throw first instanceof Error ? first : new Error("The public site admin history could not be read.");
  }
  return toRows(bodies, failures[0]);
}

/* ------------------------------------------------------------------ */
/* Writing the copy into this workspace                                */
/* ------------------------------------------------------------------ */

async function syncWorkspace(db: Db, workspaceId: number, token: string): Promise<number> {
  const { rows, warning } = await pullSiteHistory(token);
  await db.transaction(async tx => {
    await tx.delete(siteHistory).where(eq(siteHistory.workspaceId, workspaceId));
    if (rows.length > 0) {
      await tx.insert(siteHistory).values(rows.map(row => ({ workspaceId, ...row })));
    }
  });
  await db
    .update(siteConnections)
    .set({ lastSyncAt: new Date(), lastError: warning })
    .where(eq(siteConnections.workspaceId, workspaceId));
  return rows.length;
}

async function storedToken(db: Db, workspaceId: number): Promise<string | null> {
  const [connection] = await db.select().from(siteConnections).where(eq(siteConnections.workspaceId, workspaceId)).limit(1);
  if (!connection) return null;
  return openToken(connection.token);
}

/** A site read must never cost the app a 500. The message travels to the screen instead. */
function siteError(error: unknown): TRPCError {
  return new TRPCError({
    code: "BAD_REQUEST",
    message: error instanceof Error ? error.message : "The public site admin history could not be read.",
  });
}

async function siteContext(ctx: TrpcContext) {
  const { db, workspace } = await ensureWorkspace(ctx.user!.id);
  const [me] = await db
    .select()
    .from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, ctx.user!.id)))
    .limit(1);
  if (!me) throw new TRPCError({ code: "FORBIDDEN", message: "Workspace access denied" });
  const access = effectiveAccess(me.role, me.access);
  if (!has(access, "team")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only an owner or admin can read the public site's admin history." });
  }
  return { db, workspace, userId: ctx.user!.id };
}

export const siteRouter = router({
  history: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace } = await siteContext(ctx);
    await ensureSiteSchema(db);
    const [connection] = await db.select().from(siteConnections).where(eq(siteConnections.workspaceId, workspace.id)).limit(1);
    const rows = await db
      .select({
        id: siteHistory.id,
        kind: siteHistory.kind,
        title: siteHistory.title,
        detail: siteHistory.detail,
        status: siteHistory.status,
        country: siteHistory.country,
        occurredAt: siteHistory.occurredAt,
      })
      .from(siteHistory)
      .where(eq(siteHistory.workspaceId, workspace.id))
      .orderBy(desc(siteHistory.occurredAt))
      .limit(MAX_ROWS);
    const counts = rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.kind]: (all[row.kind] ?? 0) + 1 }), {});
    return {
      siteUrl: siteBaseUrl(),
      connected: Boolean(connection),
      connectedAt: connection?.connectedAt ?? null,
      lastSyncAt: connection?.lastSyncAt ?? null,
      lastError: connection?.lastError ?? null,
      counts,
      rows,
    };
  }),

  connect: protectedProcedure
    .input(z.object({ password: z.string().min(1).max(200) }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await siteContext(ctx);
      await ensureSiteSchema(db);
      try {
        const token = await authenticate(input.password);
        const sealed = sealToken(token);
        await db
          .insert(siteConnections)
          .values({ workspaceId: workspace.id, token: sealed, connectedBy: userId })
          .onDuplicateKeyUpdate({ set: { token: sealed, connectedBy: userId, connectedAt: new Date(), lastError: null } });
        const imported = await syncWorkspace(db, workspace.id, token);
        return { ok: true, imported };
      } catch (error) {
        throw siteError(error);
      }
    }),

  sync: protectedProcedure.mutation(async ({ ctx }) => {
    const { db, workspace } = await siteContext(ctx);
    await ensureSiteSchema(db);
    const token = await storedToken(db, workspace.id).catch(error => {
      throw siteError(error);
    });
    if (!token) throw new TRPCError({ code: "BAD_REQUEST", message: "Connect the public site with its admin password first." });
    try {
      const imported = await syncWorkspace(db, workspace.id, token);
      return { ok: true, imported };
    } catch (error) {
      const message = error instanceof Error ? error.message : "The public site admin history could not be read.";
      await db.update(siteConnections).set({ lastError: message.slice(0, 400) }).where(eq(siteConnections.workspaceId, workspace.id));
      throw siteError(error);
    }
  }),

  disconnect: protectedProcedure.mutation(async ({ ctx }) => {
    const { db, workspace } = await siteContext(ctx);
    await ensureSiteSchema(db);
    await db.transaction(async tx => {
      await tx.delete(siteHistory).where(eq(siteHistory.workspaceId, workspace.id));
      await tx.delete(siteConnections).where(eq(siteConnections.workspaceId, workspace.id));
    });
    return { ok: true };
  }),
});

/* ------------------------------------------------------------------ */
/* Schema                                                              */
/* ------------------------------------------------------------------ */

let siteSchemaReady = false;

/** Creates the site tables and the revenue columns once per server instance, not on every read. */
export async function ensureSiteSchema(db: Db) {
  if (siteSchemaReady) return;
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS siteConnections (
    id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
    workspaceId int NOT NULL,
    token text NOT NULL,
    connectedBy int, connectedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lastSyncAt timestamp NULL, lastError varchar(400),
    UNIQUE KEY site_connections_workspace_uq (workspaceId)
  )`));
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS siteHistory (
    id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
    workspaceId int NOT NULL,
    kind varchar(20) NOT NULL, externalId varchar(190) NOT NULL,
    title varchar(200) NOT NULL, detail varchar(500), status varchar(60), country varchar(56),
    occurredAt timestamp NOT NULL, createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY site_history_workspace_external_uq (workspaceId, kind, externalId),
    KEY site_history_workspace_date_idx (workspaceId, occurredAt)
  )`));
  for (const column of [
    "revenueMinor int NOT NULL DEFAULT 0",
    "revenueCurrency varchar(3) NOT NULL DEFAULT 'USD'",
    "revenueAsOf varchar(10) NULL",
    "revenueNote varchar(200) NULL",
  ]) {
    try {
      await db.execute(sql.raw(`ALTER TABLE workspaces ADD COLUMN ${column}`));
    } catch {
      // The column already exists on an older table.
    }
  }
  siteSchemaReady = true;
}
