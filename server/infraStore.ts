import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { getDb } from "./db";
import { projectInfraSnapshots, projectVercelLinks } from "../drizzle/schema";
import type { VercelDeployment } from "./vercelClient";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

/** Snapshots kept per project. Older ones are dropped so the table stays small. */
export const SNAPSHOT_HISTORY = 20;

/** True when this database does not have the Vercel tables yet (migration not applied). */
export function isMissingInfraTable(error: unknown): boolean {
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

export type VercelLink = { projectId: string };

export type InfraSnapshot = {
  id: number;
  monitorId: number;
  capturedAt: Date;
  ok: boolean;
  deploymentState: string;
  deploymentUrl: string;
  deploymentTarget: string;
  deploymentCommit: string;
  deploymentMessage: string;
  deployedAt: Date | null;
  deployments: VercelDeployment[];
  detail: string;
};

/* ------------------------------------------------------------------ */
/* Which Vercel project builds a monitored site                       */
/* ------------------------------------------------------------------ */

export async function readLink(db: Db, workspaceId: number, monitorId: number): Promise<VercelLink | null> {
  try {
    const [row] = await db
      .select({ projectId: projectVercelLinks.projectId })
      .from(projectVercelLinks)
      .where(and(eq(projectVercelLinks.workspaceId, workspaceId), eq(projectVercelLinks.monitorId, monitorId)))
      .limit(1);
    return row ? { projectId: row.projectId } : null;
  } catch (error) {
    if (isMissingInfraTable(error)) return null;
    throw error;
  }
}

export async function readLinks(db: Db, workspaceId: number): Promise<Map<number, VercelLink>> {
  try {
    const rows = await db
      .select({ monitorId: projectVercelLinks.monitorId, projectId: projectVercelLinks.projectId })
      .from(projectVercelLinks)
      .where(eq(projectVercelLinks.workspaceId, workspaceId));
    return new Map(rows.map(row => [row.monitorId, { projectId: row.projectId }]));
  } catch (error) {
    if (isMissingInfraTable(error)) return new Map();
    throw error;
  }
}

/** One link per monitored project: saving again replaces the old mapping. */
export async function saveLink(
  db: Db,
  values: { workspaceId: number; monitorId: number; projectId: string; connectedBy: number }
): Promise<void> {
  const [existing] = await db
    .select({ id: projectVercelLinks.id })
    .from(projectVercelLinks)
    .where(and(eq(projectVercelLinks.workspaceId, values.workspaceId), eq(projectVercelLinks.monitorId, values.monitorId)))
    .limit(1);
  if (existing) {
    await db
      .update(projectVercelLinks)
      .set({ projectId: values.projectId, connectedBy: values.connectedBy })
      .where(eq(projectVercelLinks.id, existing.id));
    return;
  }
  await db.insert(projectVercelLinks).values({
    workspaceId: values.workspaceId,
    monitorId: values.monitorId,
    projectId: values.projectId,
    connectedBy: values.connectedBy,
  });
}

export async function deleteLink(db: Db, workspaceId: number, monitorId: number): Promise<void> {
  await db
    .delete(projectVercelLinks)
    .where(and(eq(projectVercelLinks.workspaceId, workspaceId), eq(projectVercelLinks.monitorId, monitorId)));
}

/* ------------------------------------------------------------------ */
/* Cached Vercel answers                                              */
/* ------------------------------------------------------------------ */

function parseDeployments(raw: string | null): VercelDeployment[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as unknown;
    return Array.isArray(value) ? (value as VercelDeployment[]) : [];
  } catch {
    return [];
  }
}

type SnapshotRow = typeof projectInfraSnapshots.$inferSelect;

function toSnapshot(row: SnapshotRow): InfraSnapshot {
  return {
    id: row.id,
    monitorId: row.monitorId,
    capturedAt: row.capturedAt,
    ok: row.ok,
    deploymentState: row.deploymentState,
    deploymentUrl: row.deploymentUrl,
    deploymentTarget: row.deploymentTarget,
    deploymentCommit: row.deploymentCommit,
    deploymentMessage: row.deploymentMessage,
    deployedAt: row.deployedAt,
    deployments: parseDeployments(row.deployments),
    detail: row.detail,
  };
}

export async function readSnapshot(db: Db, workspaceId: number, monitorId: number): Promise<InfraSnapshot | null> {
  try {
    const [row] = await db
      .select()
      .from(projectInfraSnapshots)
      .where(and(eq(projectInfraSnapshots.workspaceId, workspaceId), eq(projectInfraSnapshots.monitorId, monitorId)))
      .orderBy(desc(projectInfraSnapshots.id))
      .limit(1);
    return row ? toSnapshot(row) : null;
  } catch (error) {
    if (isMissingInfraTable(error)) return null;
    throw error;
  }
}

/**
 * The newest snapshot of every project in one read. TiDB rejects a subquery in a join
 * condition, so the newest id comes from a grouped table first.
 */
export async function readLatestSnapshots(db: Db, workspaceId: number): Promise<Map<number, InfraSnapshot>> {
  try {
    const rows = await db
      .select()
      .from(projectInfraSnapshots)
      .leftJoin(
        db
          .select({
            monitorId: projectInfraSnapshots.monitorId,
            lastId: sql<number>`max(${projectInfraSnapshots.id})`.as("lastId"),
          })
          .from(projectInfraSnapshots)
          .where(eq(projectInfraSnapshots.workspaceId, workspaceId))
          .groupBy(projectInfraSnapshots.monitorId)
          .as("latestSnapshot"),
        eq(projectInfraSnapshots.id, sql`latestSnapshot.lastId`)
      )
      .where(eq(projectInfraSnapshots.workspaceId, workspaceId));
    const map = new Map<number, InfraSnapshot>();
    for (const row of rows) {
      if (!row.projectInfraSnapshots) continue;
      const snapshot = toSnapshot(row.projectInfraSnapshots);
      map.set(snapshot.monitorId, snapshot);
    }
    return map;
  } catch (error) {
    if (isMissingInfraTable(error)) return new Map();
    throw error;
  }
}

export async function saveSnapshot(
  db: Db,
  values: {
    workspaceId: number;
    monitorId: number;
    ok: boolean;
    deployments: VercelDeployment[];
    detail: string;
  }
): Promise<InfraSnapshot> {
  const latest = values.deployments[0] ?? null;
  const [inserted] = await db
    .insert(projectInfraSnapshots)
    .values({
      workspaceId: values.workspaceId,
      monitorId: values.monitorId,
      ok: values.ok,
      deploymentState: latest?.state ?? "",
      deploymentUrl: latest?.url ?? "",
      deploymentTarget: latest?.target ?? "",
      deploymentCommit: latest?.commitRef ?? "",
      deploymentMessage: latest?.commitMessage ?? "",
      deployedAt: latest ? new Date(latest.createdAt) : null,
      deployments: JSON.stringify(values.deployments),
      detail: values.detail.slice(0, 300),
    })
    .$returningId();

  await db
    .select({ id: projectInfraSnapshots.id })
    .from(projectInfraSnapshots)
    .where(eq(projectInfraSnapshots.monitorId, values.monitorId))
    .orderBy(desc(projectInfraSnapshots.id))
    .limit(SNAPSHOT_HISTORY)
    .then(async keep => {
      if (keep.length < SNAPSHOT_HISTORY) return;
      const oldestKept = keep[keep.length - 1].id;
      await db
        .delete(projectInfraSnapshots)
        .where(and(eq(projectInfraSnapshots.monitorId, values.monitorId), lt(projectInfraSnapshots.id, oldestKept)));
    });

  const [row] = await db.select().from(projectInfraSnapshots).where(eq(projectInfraSnapshots.id, inserted.id)).limit(1);
  return toSnapshot(row);
}
