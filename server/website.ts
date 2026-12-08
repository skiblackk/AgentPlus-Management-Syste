import { and, desc, eq, sql } from "drizzle-orm";
import type { Express } from "express";
import { z } from "zod";
import { websiteEvents } from "../drizzle/schema";
import { getSharedWorkspace, ensureWorkspace } from "./workspace";
import { protectedProcedure, router } from "./_core/trpc";
import { ENV } from "./_core/env";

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
      return db.select().from(websiteEvents).where(and(...conditions)).orderBy(desc(websiteEvents.occurredAt)).limit(input?.limit ?? 100);
    }),

  ingest: protectedProcedure.mutation(async () => {
    throw new Error("Website events are ingested through the server bridge.");
  }),
});

export async function ingestWebsiteEvent(input: z.infer<typeof eventInput>, token: string) {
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
    payload: input.payload ?? null,
    occurredAt: input.occurredAt ? new Date(input.occurredAt) : new Date(),
  }).onDuplicateKeyUpdate({ set: { payload: input.payload ?? null, status: input.status ?? null, summary: input.summary ?? null } });
}

async function ensureWebsiteEventsTable(db: Awaited<ReturnType<typeof import("./db").getDb>>) {
  if (!db) throw new Error("Database is not available");
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS websiteEvents (
    id int AUTO_INCREMENT NOT NULL PRIMARY KEY,
    workspaceId int NOT NULL,
    eventType enum('visitor','order','subscriber','analytics','whatsapp') NOT NULL,
    externalId varchar(180) NOT NULL,
    visitorId varchar(180), name varchar(200), email varchar(320), phone varchar(80),
    service varchar(200), status varchar(80), source varchar(180), page varchar(500), summary varchar(500),
    payload json, occurredAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY website_events_workspace_external_uq (workspaceId, externalId),
    KEY website_events_workspace_date_idx (workspaceId, occurredAt),
    KEY website_events_workspace_type_idx (workspaceId, eventType, occurredAt)
  )`));
}

export { eventInput };

export function registerWebsiteRoutes(app: Express) {
  app.post("/api/website/events", async (req, res) => {
    try {
      const parsed = eventInput.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Invalid website event" });
      await ingestWebsiteEvent(parsed.data, req.get("x-agentplus-website-token") || "");
      return res.json({ ok: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Website event could not be stored";
      return res.status(message === "Invalid website ingest token" ? 401 : 503).json({ error: message });
    }
  });
}
