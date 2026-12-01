import { TRPCError } from "@trpc/server";
import { eq, sql } from "drizzle-orm";
import { workspaceMembers, workspaces } from "../drizzle/schema";
import { getDb } from "./db";

const SHARED_WORKSPACE_KEY = "agentsplus-shared-workspace";

function requireDb() {
  return getDb().then(db => {
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database is not available" });
    return db;
  });
}

/** Create the shared workspace and enroll the signed-in user in it. */
export async function ensureWorkspace(userId: number) {
  const db = await requireDb();
  await db.insert(workspaces).values({ stableKey: SHARED_WORKSPACE_KEY, name: "Agentsplus", websiteUrl: "" })
    .onDuplicateKeyUpdate({ set: { stableKey: sql`${workspaces.stableKey}` } });
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.stableKey, SHARED_WORKSPACE_KEY)).limit(1);
  if (!workspace) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Shared workspace could not be initialized" });
  const [existingMember] = await db.select({ id: workspaceMembers.id }).from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, workspace.id)).limit(1);
  await db.insert(workspaceMembers).values({ workspaceId: workspace.id, userId, role: existingMember ? "staff" : "owner" })
    .onDuplicateKeyUpdate({ set: { userId } });
  return { db, workspace };
}
