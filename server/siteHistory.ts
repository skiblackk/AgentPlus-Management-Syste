import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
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
 * site exchanges for a session token. An owner or admin enters that password
 * here once; the token is sealed with SESSION_SECRET and never leaves the
 * server. The site's own admin records are then copied into this workspace so
 * the history stays readable even when the site is offline.
 */

const DEFAULT_SITE_URL = "https://agentsplus.online";
const TIMEOUT_MS = 8_000;
const MAX_ROWS_PER_SOURCE = 120;
const MAX_INSERT = 600;
const CHUNK = 100;

export function siteBaseUrl(): string {
  return (process.env.AGENTPLUS_SITE_URL?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, "");
}

export const SITE_KINDS = ["visitor", "order", "inquiry", "subscriber", "notification"] as const;
export type SiteHistoryKind = (typeof SITE_KINDS)[number];

export type SiteHistoryRow = {
  kind: SiteHistoryKind;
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

/** One call to the site. A rejected session is reported as a plain English message, not a 500. */
async function siteRequest(path: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${siteBaseUrl()}${path}`, { ...init, signal: controller.signal, cache: "no-store" });
    const body = await response.json().catch(() => null);
    return { status: response.status, body };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(`The public site did not answer ${path} within ${Math.round(TIMEOUT_MS / 1000)} seconds.`);
    }
    throw new Error(`The public site could not be reached for ${path}.`);
  } finally {
    clearTimeout(timer);
  }
}

function errorText(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const value = (body as Record<string, unknown>).error;
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 300) : null;
}

/** A cheap public read, used by the card to say whether the site answers and has an admin password. */
export type SiteStatus = {
  siteUrl: string;
  reachable: boolean;
  adminPassword: boolean;
  backend: string | null;
  checkedAt: Date;
  detail: string | null;
};

/**
 * The status card is a live call to another site, so it is kept for a minute and shared
 * between callers. Without this, every visit to the Website or Integrations screen paid
 * the full round trip, and a slow site held the screen for up to eight seconds.
 */
const STATUS_TTL_MS = 60_000;
let statusCache: { at: number; value: SiteStatus } | null = null;
let statusInFlight: Promise<SiteStatus> | null = null;

export async function readSiteStatus(): Promise<SiteStatus> {
  if (statusCache && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.value;
  if (statusInFlight) return statusInFlight;
  statusInFlight = readSiteStatusFresh()
    .then(value => {
      statusCache = { at: Date.now(), value };
      return value;
    })
    .finally(() => {
      statusInFlight = null;
    });
  return statusInFlight;
}

async function readSiteStatusFresh(): Promise<SiteStatus> {
  const siteUrl = siteBaseUrl();
  const checkedAt = new Date();
  try {
    const { status, body } = await siteRequest("/api/status", {
      method: "GET",
      headers: { accept: "application/json" },
    });
    const record = (body ?? {}) as Record<string, unknown>;
    if (status >= 400 || !body || typeof body !== "object") {
      return {
        siteUrl,
        reachable: false,
        adminPassword: false,
        backend: null,
        checkedAt,
        detail: errorText(body) ?? `The site answered ${status} for /api/status.`,
      };
    }
    return {
      siteUrl,
      reachable: true,
      adminPassword: record.adminPassword === true,
      backend: typeof record.backend === "string" ? record.backend.slice(0, 40) : null,
      checkedAt,
      detail: null,
    };
  } catch (error) {
    return {
      siteUrl,
      reachable: false,
      adminPassword: false,
      backend: null,
      checkedAt,
      detail: error instanceof Error ? error.message : "The public site did not answer.",
    };
  }
}

/** Swaps the site admin password for a session token. The password is never stored. */
async function authenticate(password: string): Promise<string> {
  const { status, body } = await siteRequest("/api/admin-auth", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const result = (body ?? {}) as { ok?: boolean; token?: string };
  if (result.ok && typeof result.token === "string" && result.token) return result.token;
  if (status === 401 || status === 403) {
    throw new Error(
      errorText(body) ??
        "The public site did not accept that password. Check it at agentsplus.online/agentplus.admin. If the site has no admin password set, set one there first."
    );
  }
  if (!result.ok) throw new Error(errorText(body) ?? `The public site answered ${status} for the admin sign-in.`);
  throw new Error("The public site accepted the password but sent no session. Try again.");
}

/** The site's own admin lists, in the order the admin area shows them. */
const SOURCES: { path: string; key: string; kind: SiteHistoryKind }[] = [
  { path: "/api/visitors", key: "visitors", kind: "visitor" },
  { path: "/api/orders", key: "orders", kind: "order" },
  { path: "/api/inquiries", key: "inquiries", kind: "inquiry" },
  { path: "/api/subscribers", key: "subscribers", kind: "subscriber" },
  { path: "/api/notification-history", key: "notifications", kind: "notification" },
];

/** Takes the named list, or the first list in the body, so a renamed field still reads. */
function rowsOf(body: unknown, key: string): Record<string, unknown>[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  const direct = record[key];
  const list = Array.isArray(direct) ? direct : Object.values(record).find(Array.isArray);
  return Array.isArray(list) ? list.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object") : [];
}

function readText(row: Record<string, unknown>, keys: string[], max: number): string | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, max);
    if (typeof value === "number" && Number.isFinite(value)) return String(value).slice(0, max);
  }
  return null;
}

const TIMESTAMP_MIN = Date.UTC(2000, 0, 1);
const TIMESTAMP_MAX = Date.UTC(2038, 0, 1);

/** MySQL timestamps stop in 2038, so an odd site value becomes "now" instead of a failed insert. */
function safeDate(date: Date): Date {
  const time = date.getTime();
  if (!Number.isFinite(time) || time < TIMESTAMP_MIN || time > TIMESTAMP_MAX) return new Date();
  return date;
}

function readDate(row: Record<string, unknown>, keys: string[]): Date {
  for (const key of keys) {
    const value = row[key];
    if (typeof value !== "string" && typeof value !== "number") continue;
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return safeDate(date);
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

const ID_KEYS = ["id", "_id", "sessionId", "session_id", "reference", "orderId", "order_id"];
const COUNTRY_KEYS = ["country", "countryCode", "country_code", "geo_country", "geoCountry"];

function externalId(row: Record<string, unknown>, kind: string, index: number): string {
  const id = readText(row, ID_KEYS, 80);
  if (id) return id;
  const label = readText(row, ["email", "title", "subject", "name", "nameOrEmail"], 120) ?? "";
  return `${kind}-${index}-${digest(label + JSON.stringify(row))}`;
}

const VISITOR_KEYS = ["createdAt", "created_at", "visitedAt", "visited_at", "timestamp", "lastSeen", "last_seen"];
const ORDER_KEYS = ["createdAt", "created_at", "createdOn", "date", "updatedAt", "updated_at"];
const NOTICE_KEYS = ["sentAt", "sent_at", "createdAt", "created_at", "date", "timestamp"];

const MAPPERS: Record<SiteHistoryKind, (row: Record<string, unknown>, index: number) => SiteHistoryRow> = {
  visitor: (row, index) => ({
    kind: "visitor",
    externalId: externalId(row, "visitor", index),
    title: readText(row, ["name", "email", "visitorName", "sessionId", "session_id"], 120) ?? "Anonymous visitor",
    detail: joinDetail(
      [
        readText(row, ["page", "path", "url", "lastPage"], 200),
        readText(row, ["referrer", "source", "utm_source"], 160),
        readText(row, ["device", "deviceType", "browser"], 60),
        readText(row, ["city", "town", "geo_city"], 120),
      ],
      row
    ),
    status: readText(row, ["status", "type", "visitorType"], 60),
    country: asCountry(readText(row, COUNTRY_KEYS, 56)),
    occurredAt: readDate(row, VISITOR_KEYS),
  }),

  order: (row, index) => ({
    kind: "order",
    externalId: externalId(row, "order", index),
    title:
      readText(row, ["customerName", "customer_name", "name", "customerEmail", "email"], 120) ??
      `Order ${readText(row, ID_KEYS, 40) ?? index + 1}`,
    detail: joinDetail(
      [
        readText(row, ["service", "package", "subject", "project"], 160),
        readText(row, ["email", "customerEmail", "customer_email", "phone"], 160),
        readText(row, ["amount", "total", "budget", "price"], 40),
        readText(row, ["company", "website"], 120),
      ],
      row
    ),
    status: readText(row, ["status", "stage", "paymentStatus", "payment_status"], 60),
    country: asCountry(readText(row, COUNTRY_KEYS, 56)),
    occurredAt: readDate(row, ORDER_KEYS),
  }),

  inquiry: (row, index) => ({
    kind: "inquiry",
    externalId: externalId(row, "inquiry", index),
    title: readText(row, ["name", "customerName", "customer_name", "email"], 120) ?? "Inquiry",
    detail: joinDetail(
      [
        readText(row, ["service", "subject", "budget", "project"], 160),
        readText(row, ["email", "phone"], 160),
        readText(row, ["message", "body", "detail"], 300),
      ],
      row
    ),
    status: readText(row, ["status", "stage", "type"], 60),
    country: asCountry(readText(row, COUNTRY_KEYS, 56)),
    occurredAt: readDate(row, [...ORDER_KEYS, ...NOTICE_KEYS]),
  }),

  subscriber: (row, index) => ({
    kind: "subscriber",
    externalId: externalId(row, "subscriber", index),
    title: readText(row, ["email", "name"], 200) ?? "Subscriber",
    detail: joinDetail(
      [readText(row, ["source", "page", "referrer"], 160), readText(row, ["city", "town"], 120)],
      row
    ),
    status: readText(row, ["status", "source"], 60) ?? "subscribed",
    country: asCountry(readText(row, COUNTRY_KEYS, 56)),
    occurredAt: readDate(row, [...NOTICE_KEYS, ...VISITOR_KEYS]),
  }),

  notification: (row, index) => ({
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
    country: asCountry(readText(row, COUNTRY_KEYS, 56)),
    occurredAt: readDate(row, NOTICE_KEYS),
  }),
};

type Pulled = {
  rows: SiteHistoryRow[];
  /** The kinds the site answered for. Only these copies are replaced. */
  kinds: SiteHistoryKind[];
  warning: string | null;
};

async function pullSiteHistory(token: string): Promise<Pulled> {
  const headers = { accept: "application/json", authorization: `Bearer ${token}` };
  const responses = await Promise.allSettled(SOURCES.map(source => siteRequest(source.path, { method: "GET", headers })));

  const collected: Record<string, unknown>[] = [];
  const kinds: SiteHistoryKind[] = [];
  const problems: string[] = [];

  responses.forEach((result, index) => {
    const source = SOURCES[index];
    if (result.status === "rejected") {
      problems.push(`${source.path}: ${result.reason instanceof Error ? result.reason.message : "no answer"}`);
      return;
    }
    if (result.value.status === 401 || result.value.status === 403) {
      problems.push(`${source.path}: the site rejected the session`);
      return;
    }
    if (result.value.status >= 400) {
      problems.push(`${source.path}: the site answered ${result.value.status}`);
      return;
    }
    const rows = rowsOf(result.value.body, source.key).slice(0, MAX_ROWS_PER_SOURCE);
    kinds.push(source.kind);
    rows.forEach((row, index) => collected.push({ ...row, __kind: source.kind, __index: index }));
  });

  if (kinds.length === 0) {
    const rejected = responses.every(result => result.status === "rejected" || result.value.status === 401 || result.value.status === 403);
    throw new Error(
      rejected
        ? "The public site rejected the saved admin session. Connect again with the site admin password."
        : `The public site admin history could not be read. ${problems[0] ?? ""}`.trim()
    );
  }

  const seen = new Set<string>();
  const rows: SiteHistoryRow[] = [];
  for (const raw of collected) {
    const kind = raw.__kind as SiteHistoryKind;
    const index = Number(raw.__index ?? 0);
    const mapped = MAPPERS[kind](raw, index);
    const key = `${mapped.kind}:${mapped.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(mapped);
  }
  rows.sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

  return {
    rows: rows.slice(0, MAX_INSERT),
    kinds,
    warning: problems.length ? problems.join(" · ").slice(0, 400) : null,
  };
}

/* ------------------------------------------------------------------ */
/* Writing the copy into this workspace                                */
/* ------------------------------------------------------------------ */

/** Replaces only the lists the site answered for, so one failed endpoint never wipes good rows. */
async function storeRows(db: Db, workspaceId: number, pulled: Pulled): Promise<void> {
  await db.transaction(async tx => {
    await tx
      .delete(siteHistory)
      .where(and(eq(siteHistory.workspaceId, workspaceId), inArray(siteHistory.kind, pulled.kinds)));
    for (let start = 0; start < pulled.rows.length; start += CHUNK) {
      const slice = pulled.rows.slice(start, start + CHUNK);
      await tx.insert(siteHistory).values(slice.map(row => ({ workspaceId, ...row })));
    }
  });
  await db
    .update(siteConnections)
    .set({ lastSyncAt: new Date(), lastError: pulled.warning })
    .where(eq(siteConnections.workspaceId, workspaceId));
}

async function syncWorkspace(db: Db, workspaceId: number, token: string): Promise<number> {
  const pulled = await pullSiteHistory(token);
  await storeRows(db, workspaceId, pulled);
  return pulled.rows.length;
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
  /** Says whether agentsplus.online answers and whether its admin password is set. */
  status: protectedProcedure.query(async ({ ctx }) => {
    await siteContext(ctx);
    return readSiteStatus();
  }),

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
      .limit(150);
    const counts = rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.kind]: (all[row.kind] ?? 0) + 1 }), {});
    const countries = rows.reduce<Record<string, number>>(
      (all, row) => (row.country ? { ...all, [row.country]: (all[row.country] ?? 0) + 1 } : all),
      {} as Record<string, number>
    );
    return {
      siteUrl: siteBaseUrl(),
      connected: Boolean(connection),
      connectedAt: connection?.connectedAt ?? null,
      lastSyncAt: connection?.lastSyncAt ?? null,
      lastError: connection?.lastError ?? null,
      counts,
      countries: Object.entries(countries)
        .sort((a, b) => b[1] - a[1])
        .map(([country, count]) => ({ country, count })),
      rows,
    };
  }),

  /** Sign in with the site admin password, or paste the site's saved session token instead. */
  connect: protectedProcedure
    .input(
      z
        .object({
          password: z.string().min(1).max(200).optional(),
          token: z.string().min(10).max(4000).optional(),
        })
        .refine(value => Boolean(value.password || value.token), { message: "Enter the site admin password." })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await siteContext(ctx);
      await ensureSiteSchema(db);
      try {
        if (input.token) {
          // Read once before saving, so a stale pasted session is never stored.
          const pulled = await pullSiteHistory(input.token.trim());
          const sealed = sealToken(input.token.trim());
          await db
            .insert(siteConnections)
            .values({ workspaceId: workspace.id, token: sealed, connectedBy: userId })
            .onDuplicateKeyUpdate({ set: { token: sealed, connectedBy: userId, connectedAt: new Date(), lastError: null } });
          await storeRows(db, workspace.id, pulled);
          return { ok: true, imported: pulled.rows.length, warning: pulled.warning };
        }
        const token = await authenticate(input.password!);
        const pulled = await pullSiteHistory(token);
        const sealed = sealToken(token);
        await db
          .insert(siteConnections)
          .values({ workspaceId: workspace.id, token: sealed, connectedBy: userId })
          .onDuplicateKeyUpdate({ set: { token: sealed, connectedBy: userId, connectedAt: new Date(), lastError: null } });
        await storeRows(db, workspace.id, pulled);
        return { ok: true, imported: pulled.rows.length, warning: pulled.warning };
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
  // Ask which columns exist once, instead of sending four changes that fail on every
  // cold start. A failed statement still costs a round trip and database work.
  const [columnRows] = (await db.execute(sql`
    SELECT LOWER(COLUMN_NAME) AS name FROM information_schema.COLUMNS
    WHERE LOWER(TABLE_SCHEMA) = LOWER(DATABASE()) AND LOWER(TABLE_NAME) = 'workspaces'
  `)) as unknown as [Array<{ name: string }>];
  const present = new Set((columnRows ?? []).map(row => String(row.name)));
  for (const column of [
    { name: "revenueminor", sql: "revenueMinor int NOT NULL DEFAULT 0" },
    { name: "revenuecurrency", sql: "revenueCurrency varchar(3) NOT NULL DEFAULT 'USD'" },
    { name: "revenueasof", sql: "revenueAsOf varchar(10) NULL" },
    { name: "revenuenote", sql: "revenueNote varchar(200) NULL" },
  ]) {
    if (present.has(column.name)) continue;
    await db.execute(sql.raw(`ALTER TABLE workspaces ADD COLUMN ${column.sql}`));
  }
  siteSchemaReady = true;
}
