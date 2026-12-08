import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, like, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { aiNews, services } from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { has } from "./access";
import { actor, notify } from "./business";
import { LlmHttpError, invokeLLM } from "./_core/llm";
import { businessDayStart } from "./businessDate";
import { llmText } from "./researchDiff";
import { NEWS_SOURCES, fetchSourceFeed, splitAnalysis } from "./newsFeed";

/* ------------------------------------------------------------------ */
/* Limits                                                              */
/* ------------------------------------------------------------------ */

/**
 * How long a fetched feed is trusted. This is the whole freshness story: a refresh
 * costs eight small HTTP requests, so it runs at most once a minute per instance no
 * matter how many people have the page open. Anyone with the app open therefore sees
 * a story within about a minute of the feed carrying it.
 */
const REFRESH_WINDOW_MS = 60_000;
/** Stories older than this are not worth ingesting from a feed archive. */
const MAX_AGE_MS = 21 * 86_400_000;
/** Old stories are pruned so the table cannot grow without bound. */
const RETAIN_MS = 45 * 86_400_000;
const PER_SOURCE = 24;
const FEED_LIMIT = 90;
/** Push notifications for arriving news are coalesced to at most one per window. */
const ANNOUNCE_GAP_MS = 15 * 60_000;
/**
 * Stories that may be explained in a business day, per workspace. A free-tier model key
 * is a small allowance, so automatic reading is rationed and anything past this is one
 * deliberate button press. Counted from the stored stories rather than from this process,
 * so it survives a cold start; a manual read is a read too and counts towards the day.
 */
const AUTO_READS_PER_DAY = 20;

export const MAX_TITLE_LENGTH = 480;

/* ------------------------------------------------------------------ */
/* Per-instance state                                                  */
/* ------------------------------------------------------------------ */

type Refresh = { at: number; running: Promise<number> };
const refreshers = new Map<number, Refresh>();
const announced = new Map<number, number>();
/** When this instance last finished reading the feeds, even if they carried nothing new. */
const checked = new Map<number, number>();

type Db = Awaited<ReturnType<typeof actor>>["db"];

/**
 * How much of today's allowance is already spent. Read from the stories themselves:
 * `analysedAt` is written whenever a story is explained, so the count survives a cold
 * start, and a second warm instance sees the same number instead of its own fresh 20.
 * One small indexed count, and only when the page is about to read on its own.
 */
async function analysedToday(db: Db, workspaceId: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)` })
    .from(aiNews)
    .where(and(eq(aiNews.workspaceId, workspaceId), gte(aiNews.analysedAt, businessDayStart())));
  return Number(row?.total ?? 0);
}

/** Matching punctuation- and case-insensitively is how one story is recognised twice. */
function normaliseTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 160);
}

async function newsActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "news")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the AI news desk." });
  }
  return membership;
}

/** Drizzle keeps the driver's error code on the cause chain, not always on the error. */
function missingTable(error: unknown): boolean {
  let current = error as { code?: unknown; message?: unknown; cause?: unknown } | undefined;
  const seen = new Set<unknown>();
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if (current.code === "ER_NO_SUCH_TABLE") return true;
    if (typeof current.message === "string" && /table .*(doesn't|does not) exist/i.test(current.message)) return true;
    current = current.cause as typeof current;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Intake                                                              */
/* ------------------------------------------------------------------ */

/** Reads every feed and stores only what this workspace has not seen before. */
async function ingest(db: Db, workspaceId: number): Promise<number> {
  const settled = await Promise.allSettled(NEWS_SOURCES.map(source => fetchSourceFeed(source, PER_SOURCE)));
  const candidates = settled.flatMap(result => (result.status === "fulfilled" ? result.value : []));
  if (candidates.length === 0) return 0;

  const known = await db
    .select({ guid: aiNews.guid, title: aiNews.title })
    .from(aiNews)
    .where(eq(aiNews.workspaceId, workspaceId))
    .orderBy(desc(aiNews.id))
    .limit(500);

  const guids = new Set(known.map(row => row.guid));
  const titles = new Set(known.map(row => normaliseTitle(row.title)));
  const cutoff = Date.now() - MAX_AGE_MS;
  const rows: (typeof aiNews.$inferInsert)[] = [];

  for (const item of candidates.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())) {
    if (item.publishedAt.getTime() < cutoff) continue;
    if (guids.has(item.guid)) continue;
    const key = normaliseTitle(item.title);
    if (!key || titles.has(key)) continue;
    guids.add(item.guid);
    titles.add(key);
    rows.push({
      workspaceId,
      guid: item.guid,
      source: item.source,
      sourceLabel: item.sourceLabel,
      region: item.region,
      title: item.title.slice(0, MAX_TITLE_LENGTH),
      url: item.url,
      excerpt: item.excerpt || null,
      publishedAt: item.publishedAt,
    });
  }

  if (rows.length === 0) return 0;

  // Two warm instances can refresh at the same moment; the unique index turns the
  // loser into a no-op instead of an error.
  await db
    .insert(aiNews)
    .values(rows)
    .onDuplicateKeyUpdate({ set: { fetchedAt: sql`fetchedAt` } });

  await db
    .delete(aiNews)
    .where(and(eq(aiNews.workspaceId, workspaceId), lt(aiNews.publishedAt, new Date(Date.now() - RETAIN_MS))));

  return rows.length;
}

/**
 * Runs the intake at most once per window per instance. The promise is shared, so ten
 * open tabs cost one set of feed requests rather than ten.
 */
function refresh(db: Db, workspaceId: number, force = false): Promise<number> {
  const now = Date.now();
  const current = refreshers.get(workspaceId);
  if (!force && current && now - current.at < REFRESH_WINDOW_MS) return current.running;

  const running = ingest(db, workspaceId)
    .then(inserted => {
      checked.set(workspaceId, Date.now());
      return inserted;
    })
    .catch(error => {
      // A dead feed must never break the page; the stored stories are still served.
      console.warn("[news] refresh failed", error);
      checked.set(workspaceId, Date.now());
      return 0;
    });
  refreshers.set(workspaceId, { at: now, running });
  return running;
}

/** Tells the workspace once, not once per story, and not more than every fifteen minutes. */
async function announce(db: Db, workspaceId: number, count: number) {
  const last = announced.get(workspaceId) ?? 0;
  if (Date.now() - last < ANNOUNCE_GAP_MS) return;
  announced.set(workspaceId, Date.now());
  await notify(
    db,
    workspaceId,
    "news",
    count === 1 ? "A new AI story just landed" : `${count} new AI stories just landed`,
    "Open the AI news desk for the summary and what it means for the business.",
    "/news"
  ).catch(error => console.warn("[news] announcement failed", error));
}

/* ------------------------------------------------------------------ */
/* The AI's read                                                       */
/* ------------------------------------------------------------------ */

/** What the business actually sells, so the impact is about them and not about AI in general. */
async function businessProfile(db: Db, workspace: { id: number; name: string; websiteUrl: string }) {
  const rows = await db
    .select({ name: services.name, category: services.category })
    .from(services)
    .where(and(eq(services.workspaceId, workspace.id), eq(services.active, true)))
    .limit(8);
  const offer = [...new Set(rows.map(row => row.name).filter(Boolean))];
  return [
    `The business is ${workspace.name || "a small software and digital services company"}.`,
    offer.length ? `What it sells: ${offer.join("; ")}.` : "",
    workspace.websiteUrl?.trim() ? `Its website is ${workspace.websiteUrl.trim()}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export const newsRouter = router({
  /**
   * What is already stored, and nothing else. Reading the newsrooms is deliberately a
   * separate request: the page paints from the table straight away and asks for a
   * refresh alongside it, so one slow publisher can never hold up the screen.
   */
  feed: protectedProcedure
    .input(z.object({ q: z.string().trim().max(120).optional(), source: z.string().trim().max(48).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const { db, workspace } = await newsActor(ctx);
      const sources = NEWS_SOURCES.map(({ key, label, region }) => ({ key, label, region }));

      const search = input?.q?.trim();
      const filters = [eq(aiNews.workspaceId, workspace.id)];
      if (search) {
        const pattern = `%${search.replace(/[%_]/g, match => `\\${match}`)}%`;
        const match = or(like(aiNews.title, pattern), like(aiNews.excerpt, pattern), like(aiNews.sourceLabel, pattern));
        if (match) filters.push(match);
      }
      if (input?.source) filters.push(eq(aiNews.source, input.source));

      try {
        const instanceChecked = checked.get(workspace.id) ?? 0;
        const [rows, newest] = await Promise.all([
          db
            .select({
              id: aiNews.id,
              source: aiNews.source,
              sourceLabel: aiNews.sourceLabel,
              region: aiNews.region,
              title: aiNews.title,
              url: aiNews.url,
              excerpt: aiNews.excerpt,
              publishedAt: aiNews.publishedAt,
              analysis: aiNews.analysis,
              impact: aiNews.impact,
              analysisModel: aiNews.analysisModel,
            })
            .from(aiNews)
            .where(and(...filters))
            .orderBy(desc(aiNews.publishedAt), desc(aiNews.id))
            .limit(FEED_LIMIT),
          // The stored check time only matters on a cold instance; once this one has
          // refreshed, its own record answers the question without another query.
          instanceChecked > 0
            ? Promise.resolve(null)
            : db
                .select({ at: sql<Date | null>`max(${aiNews.fetchedAt})` })
                .from(aiNews)
                .where(eq(aiNews.workspaceId, workspace.id))
                .then(found => found[0] ?? null),
        ]);

        // The newest stored fetch, or whatever this instance checked last: both mean the
        // list is current, so the browser does not keep re-reading the feeds.
        const raw = newest?.at as unknown;
        const storedAt =
          raw instanceof Date ? raw.getTime() : typeof raw === "string" ? Date.parse(raw) : 0;
        const lastChecked = Math.max(
          Number.isFinite(storedAt) ? storedAt : 0,
          checked.get(workspace.id) ?? 0
        );

        return {
          items: rows,
          sources,
          refreshedAt: lastChecked > 0 ? new Date(lastChecked).toISOString() : null,
          setupRequired: false,
          /** Never checked, or older than one refresh window: the browser should ask. */
          stale: lastChecked === 0 || Date.now() - lastChecked > REFRESH_WINDOW_MS,
          /** How many of the visible stories still have no AI read on them. */
          unread: rows.filter(row => !row.analysis).length,
        };
      } catch (error) {
        if (missingTable(error)) {
          return { items: [], sources, refreshedAt: null, setupRequired: true, stale: false, unread: 0 };
        }
        throw error;
      }
    }),

  /** The person asking for new stories right now, rather than whenever the window closes. */
  refresh: protectedProcedure.mutation(async ({ ctx }) => {
    const { db, workspace } = await newsActor(ctx);
    const inserted = await refresh(db, workspace.id, true);
    if (inserted > 0) await announce(db, workspace.id, inserted);
    return { inserted, refreshedAt: new Date().toISOString() };
  }),

  /** Explains one story and says what it could mean for this business. Stored once, read often. */
  analyse: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        force: z.boolean().optional(),
        /** True when the page is reading on its own, which is what the daily ration covers. */
        auto: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await newsActor(ctx);
      const [item] = await db
        .select()
        .from(aiNews)
        .where(and(eq(aiNews.id, input.id), eq(aiNews.workspaceId, workspace.id)))
        .limit(1);
      if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "That story has left the feed." });

      if (item.analysis && !input.force) {
        return { analysis: item.analysis, impact: item.impact ?? "", model: item.analysisModel ?? null, cached: true };
      }

      if (input.auto && (await analysedToday(db, workspace.id)) >= AUTO_READS_PER_DAY) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message:
            "The AI desk has used today's automatic reads, so the rest are left for you to ask for. Press Explain this on a story you need, or come back tomorrow.",
        });
      }

      const profile = await businessProfile(db, workspace);
      let result;
      try {
        result = await invokeLLM({
          messages: [
            {
              role: "system",
              content:
                "You are the market-intelligence analyst for one specific business. You read AI industry news and explain it to the owner in plain English. No hype, no marketing tone, no emoji. If a story genuinely does not matter to this business, say so instead of inventing relevance.",
            },
            {
              role: "user",
              content: [
                profile,
                "",
                `Headline: ${item.title}`,
                `Source: ${item.sourceLabel}${item.region ? ` (${item.region})` : ""}`,
                `Published: ${item.publishedAt.toISOString().slice(0, 10)}`,
                item.excerpt ? `Feed summary: ${item.excerpt}` : "",
                `Link: ${item.url}`,
                "",
                "Reply with exactly two labelled paragraphs and nothing else:",
                "EXPLANATION: what happened, in two or three sentences a busy owner understands.",
                "IMPACT: how this could plausibly affect this business — opportunities, risks, costs, or a client conversation worth having. Two or three sentences, concrete.",
              ]
                .filter(Boolean)
                .join("\n"),
            },
          ],
          maxTokens: 700,
        });
      } catch (error) {
        if (error instanceof LlmHttpError && error.status === 429) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message:
              "The AI model is rate-limiting the desk, so it cannot read another story just yet. It allows only a few reads a minute — the story is still here to read yourself, and explanations pick up again shortly.",
          });
        }
        const detail = error instanceof Error ? error.message : "The AI desk is unavailable.";
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: /not configured/i.test(detail)
            ? "The AI analyst is not configured on this deployment yet, so stories can be read but not explained."
            : `The AI analyst could not finish: ${detail.slice(0, 160)}`,
        });
      }

      const raw = llmText(result.choices[0]?.message?.content ?? "");
      const { explanation, impact } = splitAnalysis(raw);
      if (!explanation) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The AI analyst returned nothing. Try again." });
      }

      await db
        .update(aiNews)
        .set({ analysis: explanation, impact: impact || null, analysisModel: result.model ?? null, analysedAt: new Date() })
        .where(eq(aiNews.id, item.id));

      return { analysis: explanation, impact, model: result.model ?? null, cached: false };
    }),
});
