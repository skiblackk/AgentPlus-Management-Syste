import { and, desc, eq, sql } from "drizzle-orm";
import type { Express } from "express";
import { z } from "zod";
import { websiteEvents } from "../drizzle/schema";
import { getSharedWorkspace, ensureWorkspace } from "./workspace";
import { protectedProcedure, router } from "./_core/trpc";
import { ENV } from "./_core/env";

const geoText = z.string().trim().min(1).max(120);

const eventInput = z.object({
  eventType: z.enum(["visitor", "order", "subscriber", "analytics", "whatsapp"]),
  externalId: z.string().trim().min(1).max(180),
  visitorId: z.string().max(180).optional(),
  name: z.string().max(200).optional(),
  email: z.string().max(320).optional(),
  phone: z.string().max(80).optional(),
  service: z.string().max(200).optional(),
  status: z.string().max(80).optional(),
  source: z.string().max(180).optional(),
  page: z.string().max(500).optional(),
  summary: z.string().max(500).optional(),
  country: geoText.optional(),
  region: geoText.optional(),
  city: geoText.optional(),
  occurredAt: z.string().datetime().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const websiteRouter = router({
  list: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(200).default(100), type: eventInput.shape.eventType.optional() }).optional())
    .query(async ({ ctx, input }) => {
      const { db, workspace } = await ensureWorkspace(ctx.user!.id);
      await ensureWebsiteEventsTable(db);
      const conditions = [eq(websiteEvents.workspaceId, workspace.id)];
      if (input?.type) conditions.push(eq(websiteEvents.eventType, input.type));
      const rows = await db.select().from(websiteEvents).where(and(...conditions)).orderBy(desc(websiteEvents.occurredAt)).limit(input?.limit ?? 100);
      // Older rows only carried the country inside the payload, so fall back to it.
      return rows.map(row => ({ ...row, country: row.country ?? payloadCountry(row.payload) }));
    }),

  ingest: protectedProcedure.mutation(async () => {
    throw new Error("Website events are ingested through the server bridge.");
  }),
});

/** Two-letter codes are stored upper-case; anything else is kept as the visitor's country name. */
function asCountry(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text) return null;
  if (/^[a-z]{2}$/i.test(text)) return text.toUpperCase();
  return text.slice(0, 56);
}

function payloadCountry(payload: Record<string, unknown> | null | undefined): string | null {
  if (!payload) return null;
  return asCountry(payload.country ?? payload.countryCode ?? payload.country_code);
}

function firstHeader(source: { get(name: string): string | undefined }, ...names: string[]): string | null {
  for (const name of names) {
    const value = source.get(name);
    if (value && value.trim()) return value.trim();
  }
  return null;
}

/** Vercel and Cloudflare both send the visitor's country on the request. */
function geoFromRequest(req: { get(name: string): string | undefined }): { country: string | null; region: string | null; city: string | null } {
  const decode = (value: string | null) => {
    if (!value) return null;
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  return {
    country: asCountry(firstHeader(req, "x-vercel-ip-country", "cf-ipcountry", "x-geo-country", "x-country")),
    region: decode(firstHeader(req, "x-vercel-ip-country-region", "cf-region")),
    city: decode(firstHeader(req, "x-vercel-ip-city", "cf-ipcity", "x-geo-city")),
  };
}

export async function ingestWebsiteEvent(
  input: z.infer<typeof eventInput>,
  token: string,
  geo: { country?: string | null; region?: string | null; city?: string | null } = {}
) {
  if (!ENV.websiteIngestToken || token !== ENV.websiteIngestToken) throw new Error("Invalid website ingest token");
  const shared = await getSharedWorkspace();
  if (!shared) throw new Error("Database is not available");
  const db = await (await import("./db")).getDb();
  if (!db) throw new Error("Database is not available");
  await ensureWebsiteEventsTable(db);
  await db.insert(websiteEvents).values({
    workspaceId: shared.id,
    eventType: input.eventType,
    externalId: input.externalId,
    visitorId: input.visitorId ?? null,
    name: input.name ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    service: input.service ?? null,
    status: input.status ?? null,
    source: input.source ?? null,
    page: input.page ?? null,
    summary: input.summary ?? null,
    country: asCountry(input.country) ?? geo.country ?? payloadCountry(input.payload),
    region: input.region ?? geo.region ?? null,
    city: input.city ?? geo.city ?? null,
    payload: input.payload ?? null,
    occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
  }).onDuplicateKeyUpdate({ set: { payload: input.payload ?? null, status: input.status ?? null, summary: input.summary ?? null } });
}

let websiteSchemaReady = false;

/** Creates the activity table and the geo columns once per server instance, not on every read. */
export async function ensureWebsiteEventsTable(db: Awaited<ReturnType<typeof import("./db").getDb>>) {
  if (!db) throw new Error("Database is not available");
  if (websiteSchemaReady) return;
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS websiteEvents (
    id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
    workspaceId int NOT NULL,
    eventType enum('visitor','order','subscriber','analytics','whatsapp') NOT NULL,
    externalId varchar(180) NOT NULL,
    visitorId varchar(180), name varchar(200), email varchar(320), phone varchar(80),
    service varchar(200), status varchar(80), source varchar(180), page varchar(500), summary varchar(500),
    country varchar(56), region varchar(120), city varchar(120),
    payload json, occurredAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY website_events_workspace_external_uq (workspaceId, externalId),
    KEY website_events_workspace_date_idx (workspaceId, occurredAt),
    KEY website_events_workspace_type_idx (workspaceId, eventType, occurredAt)
  )`));
  // Ask which columns exist once, instead of sending three changes that fail on every
  // cold start. A failed statement still costs a round trip and database work.
  const [columnRows] = (await db.execute(sql`
    SELECT LOWER(COLUMN_NAME) AS name FROM information_schema.COLUMNS
    WHERE LOWER(TABLE_SCHEMA) = LOWER(DATABASE()) AND LOWER(TABLE_NAME) = 'websiteevents'
  `)) as unknown as [Array<{ name: string }>];
  const present = new Set((columnRows ?? []).map(row => String(row.name)));
  for (const column of [
    { name: "country", sql: "country varchar(56)" },
    { name: "region", sql: "region varchar(120)" },
    { name: "city", sql: "city varchar(120)" },
  ]) {
    if (present.has(column.name)) continue;
    await db.execute(sql.raw(`ALTER TABLE websiteEvents ADD COLUMN ${column.sql}`));
  }
  websiteSchemaReady = true;
}

export { eventInput };

export function registerWebsiteRoutes(app: Express) {
  app.post("/api/website/events", async (req, res) => {
    try {
      const parsed = eventInput.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Invalid website event" });
      await ingestWebsiteEvent(parsed.data, req.get("x-agentplus-website-token") || "", geoFromRequest(req));
      return res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Website event could not be stored";
      return res.status(message === "Invalid website ingest token" ? 401 : 503).json({ error: message });
    }
  });
}
