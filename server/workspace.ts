import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { workspaceMembers, workspaces } from "../drizzle/schema";
import { getDb } from "./db";

const SHARED_WORKSPACE_KEY = "agentsplus-shared-workspace";
/**
 * Every authenticated request looks up the workspace and the caller's membership. That is two
 * extra round trips to a remote database on every API call, which is most of the app's lag, so
 * the results are kept for a short while in the server process.
 */
const CACHE_TTL_MS = 5 * 60 * 1000;

type Workspace = typeof workspaces.$inferSelect;

let workspaceCache: { workspace: Workspace; at: number } | null = null;
const enrolledUsers = new Map<number, number>();

function requireDb() {
  return getDb().then(db => {
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database is not available" });
    return db;
  });
}

type Db = Awaited<ReturnType<typeof requireDb>>;

async function sharedWorkspace(db: Db): Promise<Workspace> {
  if (workspaceCache && Date.now() - workspaceCache.at < CACHE_TTL_MS) return workspaceCache.workspace;
  // Read first: a write on every cache miss cost a database write on a read path.
  const [existing] = await db.select().from(workspaces).where(eq(workspaces.stableKey, SHARED_WORKSPACE_KEY)).limit(1);
  if (existing) {
    workspaceCache = { workspace: existing, at: Date.now() };
    return existing;
  }
  await db.insert(workspaces).values({ stableKey: SHARED_WORKSPACE_KEY, name: "Agentsplus", websiteUrl: "" })
    .onDuplicateKeyUpdate({ set: { stableKey: sql`${workspaces.stableKey}` } });
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.stableKey, SHARED_WORKSPACE_KEY)).limit(1);
  if (!workspace) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Shared workspace could not be initialized" });
  workspaceCache = { workspace, at: Date.now() };
  return workspace;
}

async function enrollUser(db: Db, workspaceId: number, userId: number) {
  const enrolledAt = enrolledUsers.get(userId);
  if (enrolledAt && Date.now() - enrolledAt < CACHE_TTL_MS) return;
  // Read first: an existing member needs no write, and this runs on every request path.
  const [member] = await db.select({ id: workspaceMembers.id }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId))).limit(1);
  if (member) {
    enrolledUsers.set(userId, Date.now());
    return;
  }
  const [existingMember] = await db.select({ id: workspaceMembers.id }).from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspaceId)).limit(1);
  await db.insert(workspaceMembers).values({ workspaceId, userId, role: existingMember ? "staff" : "owner" })
    .onDuplicateKeyUpdate({ set: { userId } });
  enrolledUsers.set(userId, Date.now());
}

/** Create the shared workspace and enroll the signed-in user in it. */
export async function ensureWorkspace(userId: number) {
  const db = await requireDb();
  const workspace = await sharedWorkspace(db);
  await enrollUser(db, workspace.id, userId);
  return { db, workspace };
}

/** Drops the cached row so the next request reads what was just written (branding, logo). */
export function forgetWorkspaceCache() {
  workspaceCache = null;
}

/** The shared workspace row for routes that serve branding without a session. */
export async function getSharedWorkspace(): Promise<Workspace | null> {
  const db = await getDb();
  if (!db) return null;
  return sharedWorkspace(db);
}
