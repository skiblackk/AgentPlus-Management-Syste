import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, like, lt } from "drizzle-orm";
import { z } from "zod";
import { MONITOR_ENVIRONMENTS, projectMonitorChecks, projectMonitors } from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import { has } from "./access";
import { actor, audit } from "./business";

/* ------------------------------------------------------------------ */
/* Probing                                                             */
/* ------------------------------------------------------------------ */

/** A probe gives up after this long, so one dead site cannot stall the whole check. */
export const MONITOR_TIMEOUT_MS = 8000;
/** Checks kept per site; older rows are dropped so history stays cheap. */
export const CHECK_HISTORY = 60;
/** Checks summarised into the uptime figure. */
export const UPTIME_SAMPLE = 30;

export type ProbeResult = {
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  detail: string;
};

/** Adds a missing scheme, rejects anything that is not a public http(s) address. */
export function normaliseMonitorUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname.includes(".") || url.hostname === "localhost") return null;
  url.hash = "";
  return url.toString();
}

type CheckLike = { ok: boolean; latencyMs: number; checkedAt: Date | string };

export type CheckSummary = {
  checks: number;
  up: number;
  down: number;
  uptime: number | null;
  avgLatencyMs: number | null;
  lastCheckedAt: string | null;
  lastOkAt: string | null;
};

/**
 * Rolls the newest checks of one site into the numbers the page shows. Rows are expected
 * newest-first; `sample` caps how far back uptime looks.
 */
export function summariseChecks(rows: CheckLike[], sample = UPTIME_SAMPLE): CheckSummary {
  const recent = rows.slice(0, sample);
  const up = recent.filter(row => row.ok).length;
  const healthy = recent.filter(row => row.ok);
  return {
    checks: recent.length,
    up,
    down: recent.length - up,
    uptime: recent.length ? Math.round((up / recent.length) * 100) : null,
    avgLatencyMs: healthy.length
      ? Math.round(healthy.reduce((total, row) => total + row.latencyMs, 0) / healthy.length)
      : null,
    lastCheckedAt: rows[0] ? new Date(rows[0].checkedAt).toISOString() : null,
    lastOkAt: rows.find(row => row.ok) ? new Date(rows.find(row => row.ok)!.checkedAt).toISOString() : null,
  };
}

/** One GET against a site. 4xx still means the server answered, so only 5xx or a timeout is "down". */
export async function probeMonitor(url: string, timeoutMs = MONITOR_TIMEOUT_MS): Promise<ProbeResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "user-agent": "AgentPlus-Monitor/1.0 (+project monitor)", accept: "text/html,*/*;q=0.8" },
      cache: "no-store",
    });
    const latencyMs = Date.now() - started;
    const ok = response.status < 500;
    // The headers are all a monitor needs; drop the body so slow pages do not hold the socket.
    void response.body?.cancel().catch(() => undefined);
    return {
      ok,
      statusCode: response.status,
      latencyMs,
      detail: (response.statusText ? `${response.status} ${response.statusText}` : String(response.status)).slice(0, 200),
    };
  } catch (error) {
    const latencyMs = Date.now() - started;
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      statusCode: 0,
      latencyMs,
      detail: aborted ? `No response within ${Math.round(timeoutMs / 1000)}s` : "Request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Starter sites                                                       */
/* ------------------------------------------------------------------ */

/** The company's deployed projects. Only written when a workspace has no monitor rows yet. */
export const STARTER_MONITORS = [
  {
    name: "AgentPlus Management",
    url: "https://agentplusmanagement.vercel.app",
    description: "This workspace — clients, projects, finance, research and messages.",
    environment: "production" as const,
    repo: "skiblackk/AgentPlus-Management-Syste",
  },
  {
    name: "BKM Associates",
    url: "https://bkm-ug2g.vercel.app",
    description: "Operations control room for BKM Audit, Tax and Advisory.",
    environment: "production" as const,
    repo: "skiblackk/bkm",
  },
  {
    name: "AgentPlus Store",
    url: "https://newagentplusstore.vercel.app",
    description: "The public AgentPlus store and product catalogue.",
    environment: "production" as const,
    repo: "skiblackk/New-Agentplusstore",
  },
  {
    name: "AgentPlus Portfolio",
    url: "https://agentplus-portfolio.vercel.app",
    description: "Company portfolio site.",
    environment: "production" as const,
    repo: "skiblackk/agentplus-portfolio",
  },
  {
    name: "Daffy FX",
    url: "https://daffyfx.vercel.app",
    description: "Daffy FX website.",
    environment: "production" as const,
    repo: "skiblackk/daffyfx",
  },
];

/* ------------------------------------------------------------------ */
/* Retired hosts                                                       */
/* ------------------------------------------------------------------ */

/**
 * Hosts that stopped serving. Vercel disables an old deployment project, so a monitor
 * row on it reports Unreachable for ever. Rows are moved to the host that answers.
 */
export const RETIRED_HOSTS: Record<string, string> = {
  "bkm-livid.vercel.app": "https://bkm-ug2g.vercel.app",
};

let retiredHostsChecked = false;

async function moveRetiredHosts(actorState: Actor) {
  // One repair per server instance: a row cannot return to a dead host by itself,
  // and the monitor is read on every visit.
  if (retiredHostsChecked) return;
  const { db, workspace } = actorState;
  for (const [dead, live] of Object.entries(RETIRED_HOSTS)) {
    const stale = await db
      .select({ id: projectMonitors.id })
      .from(projectMonitors)
      .where(and(eq(projectMonitors.workspaceId, workspace.id), like(projectMonitors.url, `%${dead}%`)));
    if (stale.length === 0) continue;
    await db
      .update(projectMonitors)
      .set({ url: live })
      .where(and(eq(projectMonitors.workspaceId, workspace.id), inArray(projectMonitors.id, stale.map(row => row.id))));
  }
  retiredHostsChecked = true;
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

type Actor = Awaited<ReturnType<typeof actor>>;

function requireMonitor(actorState: Actor) {
  if (!has(actorState.access, "monitor")) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You do not have access to the project monitor. Ask an owner or admin to grant it for you.",
    });
  }
}

function requireTeam(actorState: Actor) {
  if (!has(actorState.access, "team")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can change the monitored projects." });
  }
}

const environment = z.enum(MONITOR_ENVIRONMENTS);

const monitorFields = {
  name: z.string().trim().min(1).max(160),
  url: z.string().trim().min(1).max(2048),
  description: z.string().trim().max(500).optional(),
  environment: environment.optional(),
  repo: z.string().trim().max(160).nullish(),
  active: z.boolean().optional(),
};

async function seedStarters(actorState: Actor) {
  const { db, workspace, userId } = actorState;
  const [existing] = await db
    .select({ id: projectMonitors.id })
    .from(projectMonitors)
    .where(eq(projectMonitors.workspaceId, workspace.id))
    .limit(1);
  if (!existing) {
    try {
      await db.insert(projectMonitors).values(
        STARTER_MONITORS.map((starter, index) => ({
          workspaceId: workspace.id,
          name: starter.name,
          url: starter.url,
          description: starter.description,
          environment: starter.environment,
          repo: starter.repo,
          active: true,
          sortOrder: index,
          createdBy: userId,
        }))
      );
    } catch {
      // Another request seeded at the same moment.
    }
  }
  // Rows saved before a host was retired still point at it.
  await moveRetiredHosts(actorState);
}

/** True when MySQL rejected a query because the monitor tables have not been migrated yet. */
function isMissingMonitorTable(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current = error as { code?: unknown; message?: unknown; cause?: unknown } | undefined;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const code = typeof current.code === "string" ? current.code : "";
    const message = typeof current.message === "string" ? current.message : "";
    if (code === "ER_NO_SUCH_TABLE" || /table .*(doesn't|does not) exist/i.test(message)) return true;
    current = current.cause as typeof current;
  }
  return false;
}

/** What the page gets while the monitor migration is still outstanding on this database. */
function pendingSetupOverview() {
  return { monitors: [], checkedAt: new Date().toISOString(), setupRequired: true };
}

async function readOverview(actorState: Actor) {
  const { db, workspace } = actorState;
  await seedStarters(actorState);
  const monitors = await db
    .select()
    .from(projectMonitors)
    .where(eq(projectMonitors.workspaceId, workspace.id))
    .orderBy(asc(projectMonitors.sortOrder), asc(projectMonitors.name));

  if (monitors.length === 0) return { monitors: [], checkedAt: new Date().toISOString(), setupRequired: false };

  const histories = await Promise.all(
    monitors.map(monitor =>
      db
        .select({
          ok: projectMonitorChecks.ok,
          latencyMs: projectMonitorChecks.latencyMs,
          checkedAt: projectMonitorChecks.checkedAt,
          detail: projectMonitorChecks.detail,
          statusCode: projectMonitorChecks.statusCode,
        })
        .from(projectMonitorChecks)
        .where(and(eq(projectMonitorChecks.workspaceId, workspace.id), eq(projectMonitorChecks.monitorId, monitor.id)))
        .orderBy(desc(projectMonitorChecks.id))
        .limit(CHECK_HISTORY)
    )
  );

  return {
    monitors: monitors.map((monitor, index) => {
      const history = histories[index];
      const latest = history[0];
      return {
        id: monitor.id,
        name: monitor.name,
        url: monitor.url,
        description: monitor.description,
        environment: monitor.environment,
        repo: monitor.repo,
        active: monitor.active,
        status: !monitor.active ? "paused" : !latest ? "unknown" : latest.ok ? "up" : "down",
        latest: latest
          ? {
              ok: latest.ok,
              statusCode: latest.statusCode,
              latencyMs: latest.latencyMs,
              detail: latest.detail,
              checkedAt: new Date(latest.checkedAt).toISOString(),
            }
          : null,
        summary: summariseChecks(history),
        // Oldest first, so the strip reads left to right like a timeline.
        history: history
          .slice(0, 20)
          .reverse()
          .map(row => ({
            ok: row.ok,
            latencyMs: row.latencyMs,
            checkedAt: new Date(row.checkedAt).toISOString(),
          })),
      };
    }),
    checkedAt: new Date().toISOString(),
    setupRequired: false,
  };
}

async function pruneHistory(actorState: Actor, monitorId: number) {
  const { db } = actorState;
  const keep = await db
    .select({ id: projectMonitorChecks.id })
    .from(projectMonitorChecks)
    .where(eq(projectMonitorChecks.monitorId, monitorId))
    .orderBy(desc(projectMonitorChecks.id))
    .limit(CHECK_HISTORY);
  if (keep.length < CHECK_HISTORY) return;
  const oldestKept = keep[keep.length - 1].id;
  await db
    .delete(projectMonitorChecks)
    .where(and(eq(projectMonitorChecks.monitorId, monitorId), lt(projectMonitorChecks.id, oldestKept)));
}

async function findMonitor(actorState: Actor, id: number) {
  const [row] = await actorState.db
    .select()
    .from(projectMonitors)
    .where(and(eq(projectMonitors.id, id), eq(projectMonitors.workspaceId, actorState.workspace.id)))
    .limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "That project is not in this monitor." });
  return row;
}

export const monitorRouter = router({
  /** Stored sites with their history. Does not touch the network. */
  overview: protectedProcedure.query(async ({ ctx }) => {
    const actorState = await actor(ctx);
    requireMonitor(actorState);
    try {
      return await readOverview(actorState);
    } catch (error) {
      if (isMissingMonitorTable(error)) return pendingSetupOverview();
      throw error;
    }
  }),

  /** Probes every active site (or the given ones) and returns the refreshed overview. */
  check: protectedProcedure
    .input(z.object({ ids: z.array(z.number().int().positive()).max(20).optional() }).optional())
    .mutation(async ({ ctx, input }) => {
      const actorState = await actor(ctx);
      requireMonitor(actorState);
      try {
        const { db, workspace } = actorState;
        const ids = input?.ids?.length ? input.ids : null;

        const rows = await db
          .select()
          .from(projectMonitors)
          .where(
            ids
              ? and(eq(projectMonitors.workspaceId, workspace.id), inArray(projectMonitors.id, ids))
              : and(eq(projectMonitors.workspaceId, workspace.id), eq(projectMonitors.active, true))
          );

        await Promise.all(
          rows.map(async monitor => {
            const result = await probeMonitor(monitor.url);
            await db.insert(projectMonitorChecks).values({
              workspaceId: workspace.id,
              monitorId: monitor.id,
              ok: result.ok,
              statusCode: result.statusCode,
              latencyMs: result.latencyMs,
              detail: result.detail,
            });
            await pruneHistory(actorState, monitor.id);
          })
        );

        return await readOverview(actorState);
      } catch (error) {
        if (isMissingMonitorTable(error)) return pendingSetupOverview();
        throw error;
      }
    }),

  create: protectedProcedure.input(z.object(monitorFields)).mutation(async ({ ctx, input }) => {
    const actorState = await actor(ctx);
    requireMonitor(actorState);
    requireTeam(actorState);
    const url = normaliseMonitorUrl(input.url);
    if (!url) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid website address, for example example.com" });

    const [row] = await actorState.db
      .insert(projectMonitors)
      .values({
        workspaceId: actorState.workspace.id,
        name: input.name,
        url,
        description: input.description ?? "",
        environment: input.environment ?? "production",
        repo: input.repo ?? null,
        active: input.active ?? true,
        sortOrder: 50,
        createdBy: actorState.userId,
      })
      .$returningId();

    await audit(actorState.db, actorState.workspace.id, actorState.userId, "monitor.create", "monitor", row.id, {
      name: input.name,
      url,
    });
    return readOverview(actorState);
  }),

  update: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), ...monitorFields, name: monitorFields.name.optional(), url: monitorFields.url.optional() }))
    .mutation(async ({ ctx, input }) => {
      const actorState = await actor(ctx);
      requireMonitor(actorState);
      requireTeam(actorState);
      await findMonitor(actorState, input.id);

      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.url !== undefined) {
        const url = normaliseMonitorUrl(input.url);
        if (!url) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid website address, for example example.com" });
        patch.url = url;
      }
      if (input.description !== undefined) patch.description = input.description;
      if (input.environment !== undefined) patch.environment = input.environment;
      if (input.repo !== undefined) patch.repo = input.repo ?? null;
      if (input.active !== undefined) patch.active = input.active;
      if (Object.keys(patch).length === 0) return readOverview(actorState);

      await actorState.db.update(projectMonitors).set(patch).where(eq(projectMonitors.id, input.id));
      await audit(actorState.db, actorState.workspace.id, actorState.userId, "monitor.update", "monitor", input.id, patch);
      return readOverview(actorState);
    }),

  remove: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actorState = await actor(ctx);
    requireMonitor(actorState);
    requireTeam(actorState);
    const monitor = await findMonitor(actorState, input.id);

    await actorState.db.delete(projectMonitorChecks).where(eq(projectMonitorChecks.monitorId, monitor.id));
    await actorState.db.delete(projectMonitors).where(eq(projectMonitors.id, monitor.id));
    await audit(actorState.db, actorState.workspace.id, actorState.userId, "monitor.remove", "monitor", monitor.id, {
      name: monitor.name,
      url: monitor.url,
    });
    return readOverview(actorState);
  }),
});
