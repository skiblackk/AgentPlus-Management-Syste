import { TRPCError } from "@trpc/server";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { projectInfraSnapshots, projectMonitorChecks, projectMonitors } from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import { has } from "./access";
import { actor, audit } from "./business";
import {
  deleteLink,
  isMissingInfraTable,
  readLink,
  readLinks,
  readSnapshot,
  saveLink,
  saveSnapshot,
  type InfraSnapshot,
} from "./infraStore";
import { CHECK_HISTORY, summariseChecks } from "./monitor";
import { VERCEL_USAGE_NOTE, VercelError, listVercelDeployments, resolveVercelProject, vercelConfigured } from "./vercelClient";

/**
 * The Vercel side of the project monitor.
 *
 * A monitor proves a site answers; this proves what is deployed on it. Vercel is read only
 * when a person asks for it, and the answer is stored, so opening a page never costs a call.
 * Without `VERCEL_TOKEN` every read says "Not connected" instead of showing a number.
 */

/** A stored answer younger than this is reused, so a button press cannot hammer Vercel. */
const REFRESH_TTL_MS = 60_000;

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
    throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can connect Vercel projects." });
  }
}

async function findMonitor(actorState: Actor, id: number) {
  const [row] = await actorState.db
    .select({
      id: projectMonitors.id,
      name: projectMonitors.name,
      url: projectMonitors.url,
      description: projectMonitors.description,
      environment: projectMonitors.environment,
      repo: projectMonitors.repo,
      active: projectMonitors.active,
    })
    .from(projectMonitors)
    .where(and(eq(projectMonitors.id, id), eq(projectMonitors.workspaceId, actorState.workspace.id)))
    .limit(1);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "That project is not in this monitor." });
  return row;
}

/** Turns a Vercel failure into an answer the page can show, and keeps the audit trail honest. */
function asTrpcError(error: unknown): TRPCError {
  if (error instanceof VercelError) {
    const code = error.status === 401 || error.status === 403 ? "PRECONDITION_FAILED" : error.status === 404 ? "NOT_FOUND" : "BAD_GATEWAY";
    return new TRPCError({ code, message: error.message });
  }
  return new TRPCError({ code: "BAD_GATEWAY", message: "Vercel could not be read right now." });
}

/** Everything the project detail page shows, built from stored rows only. */
async function readProject(actorState: Actor, id: number) {
  const { db, workspace, access } = actorState;
  const monitor = await findMonitor(actorState, id);

  const history = await db
    .select({
      ok: projectMonitorChecks.ok,
      statusCode: projectMonitorChecks.statusCode,
      latencyMs: projectMonitorChecks.latencyMs,
      detail: projectMonitorChecks.detail,
      checkedAt: projectMonitorChecks.checkedAt,
    })
    .from(projectMonitorChecks)
    .where(and(eq(projectMonitorChecks.workspaceId, workspace.id), eq(projectMonitorChecks.monitorId, id)))
    .orderBy(desc(projectMonitorChecks.id))
    .limit(CHECK_HISTORY);

  const link = await readLink(db, workspace.id, id);
  const snapshot = await readSnapshot(db, workspace.id, id);
  const latest = history[0];

  return {
    monitor: { ...monitor },
    summary: summariseChecks(history),
    status: !monitor.active ? ("paused" as const) : !latest ? ("unknown" as const) : latest.ok ? ("up" as const) : ("down" as const),
    latest: latest
      ? {
          ok: latest.ok,
          statusCode: latest.statusCode,
          latencyMs: latest.latencyMs,
          detail: latest.detail,
          checkedAt: new Date(latest.checkedAt).toISOString(),
        }
      : null,
    history: history
      .slice()
      .reverse()
      .map(row => ({
        ok: row.ok,
        statusCode: row.statusCode,
        latencyMs: row.latencyMs,
        detail: row.detail,
        checkedAt: new Date(row.checkedAt).toISOString(),
      })),
    link,
    snapshot: snapshot ? serialiseSnapshot(snapshot) : null,
    vercel: {
      configured: vercelConfigured(),
      canManage: has(access, "team"),
      usageNote: VERCEL_USAGE_NOTE,
    },
  };
}

function serialiseSnapshot(snapshot: InfraSnapshot) {
  return {
    ...snapshot,
    capturedAt: snapshot.capturedAt.toISOString(),
    deployedAt: snapshot.deployedAt ? snapshot.deployedAt.toISOString() : null,
  };
}

export const infraRouter = router({
  /** What the Integrations page needs: is the token set, and how much is connected. */
  status: protectedProcedure.query(async ({ ctx }) => {
    const actorState = await actor(ctx);
    requireMonitor(actorState);
    const { db, workspace } = actorState;

    const [monitors] = await db
      .select({ count: sql<number>`count(*)`.as("count") })
      .from(projectMonitors)
      .where(eq(projectMonitors.workspaceId, workspace.id));

    const links = await readLinks(db, workspace.id);

    let snapshots = 0;
    let lastCapturedAt: string | null = null;
    try {
      const [row] = await db
        .select({
          count: sql<number>`count(*)`.as("count"),
          last: sql<Date | null>`max(${projectInfraSnapshots.capturedAt})`.as("last"),
        })
        .from(projectInfraSnapshots)
        .where(eq(projectInfraSnapshots.workspaceId, workspace.id));
      snapshots = Number(row?.count ?? 0);
      lastCapturedAt = row?.last ? new Date(row.last).toISOString() : null;
    } catch (error) {
      if (!isMissingInfraTable(error)) throw error;
    }

    return {
      configured: vercelConfigured(),
      monitors: Number(monitors?.count ?? 0),
      linked: links.size,
      snapshots,
      lastCapturedAt,
      usageNote: VERCEL_USAGE_NOTE,
      canManage: has(actorState.access, "team"),
    };
  }),

  /** One monitored project with its probes and its last stored Vercel answer. */
  project: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const actorState = await actor(ctx);
    requireMonitor(actorState);
    return readProject(actorState, input.id);
  }),

  /** Save which Vercel project builds this site. The id is checked against Vercel first. */
  connect: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        projectId: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .regex(/^[A-Za-z0-9_.-]+$/, "Use the Vercel project id or its exact name, without a URL or spaces."),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const actorState = await actor(ctx);
      requireMonitor(actorState);
      requireTeam(actorState);
      await findMonitor(actorState, input.id);
      if (!vercelConfigured()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Vercel is not connected. Add VERCEL_TOKEN to the server environment, then reload this page.",
        });
      }

      let resolved: { id: string; name: string };
      try {
        resolved = await resolveVercelProject(input.projectId);
      } catch (error) {
        throw asTrpcError(error);
      }

      try {
        await saveLink(actorState.db, {
          workspaceId: actorState.workspace.id,
          monitorId: input.id,
          projectId: resolved.id,
          connectedBy: actorState.userId,
        });
      } catch (error) {
        if (isMissingInfraTable(error)) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "The Vercel tables are not on this database yet. Run drizzle/0024_vercel_connections.sql, then try again.",
          });
        }
        throw error;
      }

      await audit(actorState.db, actorState.workspace.id, actorState.userId, "monitor.vercel.connect", "monitor", input.id, {
        projectId: resolved.id,
        projectName: resolved.name,
      });
      return readProject(actorState, input.id);
    }),

  /** Forget the mapping. Stored deployment answers stay, so the history is not lost. */
  disconnect: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const actorState = await actor(ctx);
    requireMonitor(actorState);
    requireTeam(actorState);
    await findMonitor(actorState, input.id);
    try {
      await deleteLink(actorState.db, actorState.workspace.id, input.id);
    } catch (error) {
      if (!isMissingInfraTable(error)) throw error;
    }
    await audit(actorState.db, actorState.workspace.id, actorState.userId, "monitor.vercel.disconnect", "monitor", input.id, {});
    return readProject(actorState, input.id);
  }),

  /** One Vercel read, stored. Reuses an answer younger than a minute unless `force` is set. */
  refresh: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), force: z.boolean().optional() }))
    .mutation(async ({ ctx, input }) => {
      const actorState = await actor(ctx);
      requireMonitor(actorState);
      const monitor = await findMonitor(actorState, input.id);

      if (!vercelConfigured()) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Vercel is not connected. Add VERCEL_TOKEN to the server environment, then try again.",
        });
      }
      const link = await readLink(actorState.db, actorState.workspace.id, input.id);
      if (!link) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Connect a Vercel project to ${monitor.name} first.` });
      }

      const stored = await readSnapshot(actorState.db, actorState.workspace.id, input.id);
      if (!input.force && stored && Date.now() - stored.capturedAt.getTime() < REFRESH_TTL_MS) {
        return readProject(actorState, input.id);
      }

      let deployments;
      try {
        deployments = await listVercelDeployments(link.projectId, 8);
      } catch (error) {
        throw asTrpcError(error);
      }

      try {
        await saveSnapshot(actorState.db, {
          workspaceId: actorState.workspace.id,
          monitorId: input.id,
          ok: deployments.length > 0,
          deployments,
          detail: deployments[0] ? `Newest deployment is ${deployments[0].state}` : "Vercel returned no deployments for this project",
        });
      } catch (error) {
        if (isMissingInfraTable(error)) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "The Vercel tables are not on this database yet. Run drizzle/0024_vercel_connections.sql, then try again.",
          });
        }
        throw error;
      }

      await audit(actorState.db, actorState.workspace.id, actorState.userId, "monitor.vercel.refresh", "monitor", input.id, {
        projectId: link.projectId,
        deployments: deployments.length,
        state: deployments[0]?.state ?? null,
      });
      return readProject(actorState, input.id);
    }),
});
