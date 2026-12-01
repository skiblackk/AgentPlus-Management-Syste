import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import { parse as parseCookieHeader } from "cookie";
import { z } from "zod";
import {
  digestOwnerDeliveries,
  digestRuns,
  workBoards,
  workCellValues,
  workColumns,
  workGroups,
  workItems,
  workNotifications,
  workPeople,
  workspaceMembers,
  workspaces,
} from "../drizzle/schema";
import { getDb } from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { COOKIE_NAME } from "../shared/const";
import { createHeartbeatJob, updateHeartbeatJob } from "./_core/heartbeat";
import { invokeLLM } from "./_core/llm";
import type { TrpcContext } from "./_core/context";
import { effectiveAccess, has } from "./access";

/** The work log is a module like any other: role defaults, adjustable per member. */
function requireWork(role: string, access: Record<string, unknown> | null) {
  if (!has(effectiveAccess(role, access), "work")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the work log." });
  }
}

export const STATUSES = ["Not started", "Working on it", "Stuck", "In review", "Done"] as const;
export const PRIORITIES = ["Critical", "High", "Medium", "Low"] as const;
const statusSchema = z.enum(STATUSES);
const prioritySchema = z.enum(PRIORITIES);
const COLORS = ["#C65A3A", "#D49A3F", "#6C8A70", "#6285A5"] as const;
const SHARED_WORKSPACE_KEY = "agentsplus-shared-workspace";
const DEFAULT_BOARD_KEY = "agentsplus-client-work";
const DEFAULT_BOARD_NAME = "Client work";
/** Finished work stays on the board as the progress record; everything else is what is still owed. */
const DEFAULT_GROUPS = [
  { stableKey: "needs-doing", name: "Needs doing", color: "#C65A3A" },
  { stableKey: "in-progress", name: "In progress", color: "#D49A3F" },
  { stableKey: "waiting-on-client", name: "Waiting on client", color: "#6285A5" },
  { stableKey: "progress-log", name: "Done — progress log", color: "#6C8A70" },
] as const;
const SINGAPORE_TZ = "Asia/Singapore";
const DIGEST_CRON = "0 0 0 * * *";
const DIGEST_PATH = "/api/scheduled/overdue-digest";

const getSingaporeDate = (date = new Date()): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SINGAPORE_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

const validDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const intId = z.number().int().positive();
const optionsSchema = z.array(z.object({ label: z.string().trim().min(1).max(80), color: z.string().trim().max(32) })).max(30);

function requireDb() {
  return getDb().then(db => {
    if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database is not available" });
    return db;
  });
}

/** Create the shared workspace, enroll the signed-in user, and keep one empty board ready to fill. */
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
  const [existingBoard] = await db.select({ id: workBoards.id }).from(workBoards).where(eq(workBoards.workspaceId, workspace.id)).limit(1);
  if (!existingBoard) {
    await db.insert(workBoards).values({ workspaceId: workspace.id, stableKey: DEFAULT_BOARD_KEY, name: DEFAULT_BOARD_NAME })
      .onDuplicateKeyUpdate({ set: { stableKey: sql`${workBoards.stableKey}` } });
    const [board] = await db.select({ id: workBoards.id }).from(workBoards)
      .where(and(eq(workBoards.workspaceId, workspace.id), eq(workBoards.stableKey, DEFAULT_BOARD_KEY))).limit(1);
    if (board) {
      const [existingGroup] = await db.select({ id: workGroups.id }).from(workGroups).where(eq(workGroups.boardId, board.id)).limit(1);
      if (!existingGroup) {
        await db.insert(workGroups).values(DEFAULT_GROUPS.map((group, index) => ({
          boardId: board.id, stableKey: group.stableKey, name: group.name, color: group.color, sortOrder: index,
        }))).onDuplicateKeyUpdate({ set: { stableKey: sql`${workGroups.stableKey}` } });
      }
    }
  }
  return { db, workspace };
}


async function requireWorkspace(ctx: TrpcContext, workspaceId?: number) {
  const { db, workspace: shared } = await ensureWorkspace(ctx.user!.id);
  const targetId = workspaceId ?? shared.id;
  const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, targetId)).limit(1);
  if (!workspace) throw new TRPCError({ code: "NOT_FOUND", message: "Workspace not found" });
  const [membership] = await db.select({ id: workspaceMembers.id, role: workspaceMembers.role, access: workspaceMembers.access }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, targetId), eq(workspaceMembers.userId, ctx.user!.id))).limit(1);
  if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "Workspace access denied" });
  requireWork(membership.role, membership.access);
  return { db, workspace };
}

async function requireBoard(ctx: TrpcContext, boardId: number) {
  const { db } = await ensureWorkspace(ctx.user!.id);
  const [board] = await db.select().from(workBoards).where(eq(workBoards.id, boardId)).limit(1);
  if (!board) throw new TRPCError({ code: "NOT_FOUND", message: "Board not found" });
  const [membership] = await db.select({ id: workspaceMembers.id, role: workspaceMembers.role, access: workspaceMembers.access }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, board.workspaceId), eq(workspaceMembers.userId, ctx.user!.id))).limit(1);
  if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "Board access denied" });
  requireWork(membership.role, membership.access);
  return { db, board };
}

function sessionTokenFromContext(ctx: TrpcContext): string {
  const cookieValue = parseCookieHeader(ctx.req.headers.cookie ?? "")[COOKIE_NAME];
  if (cookieValue) return cookieValue;
  const authorization = ctx.req.headers.authorization;
  if (authorization?.startsWith("Bearer ")) return authorization.slice(7);
  return "";
}

async function authorizedItem(ctx: TrpcContext, itemId: number) {
  const { db } = await ensureWorkspace(ctx.user!.id);
  const [item] = await db.select().from(workItems).where(eq(workItems.id, itemId)).limit(1);
  if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
  const [board] = await db.select().from(workBoards).where(eq(workBoards.id, item.boardId)).limit(1);
  if (!board) throw new TRPCError({ code: "NOT_FOUND", message: "Board not found" });
  const [member] = await db.select({ id: workspaceMembers.id, role: workspaceMembers.role, access: workspaceMembers.access }).from(workspaceMembers)
    .where(and(eq(workspaceMembers.workspaceId, board.workspaceId), eq(workspaceMembers.userId, ctx.user!.id))).limit(1);
  if (!member) throw new TRPCError({ code: "FORBIDDEN", message: "Item access denied" });
  requireWork(member.role, member.access);
  return { db, item, board };
}

async function executeDigest(boardId: number, requestedDate = getSingaporeDate()) {
  const db = await requireDb();
  const [board] = await db.select().from(workBoards).where(eq(workBoards.id, boardId)).limit(1);
  if (!board) throw new TRPCError({ code: "NOT_FOUND", message: "Board not found for scheduled task" });
  const localDate = requestedDate;
  try {
    return await db.transaction(async tx => {
      await tx.insert(digestRuns).values({ boardId, localDate, status: "running" })
        .onDuplicateKeyUpdate({ set: { boardId: sql`${digestRuns.boardId}` } });
      const [run] = await tx.select().from(digestRuns).where(and(eq(digestRuns.boardId, boardId), eq(digestRuns.localDate, localDate))).limit(1);
      if (!run) throw new Error("Digest run record could not be initialized");
      if (run.status === "completed") return { id: run.id, boardId, localDate, status: "completed" as const, overdueCount: run.overdueCount, ownerCount: run.ownerCount, alreadyCompleted: true };

      const overdue = await tx.select().from(workItems).where(and(
        eq(workItems.boardId, boardId), isNotNull(workItems.dueDate), lt(workItems.dueDate, localDate), ne(workItems.status, "Done"),
      ));
      const byOwner = new Map<number, typeof overdue>();
      for (const item of overdue) if (item.ownerPersonId !== null) byOwner.set(item.ownerPersonId, [...(byOwner.get(item.ownerPersonId) ?? []), item]);
      for (const [ownerPersonId, ownerItems] of byOwner) {
        await tx.insert(digestOwnerDeliveries).values({ runId: run.id, ownerPersonId, status: "claimed", itemCount: ownerItems.length })
          .onDuplicateKeyUpdate({ set: { runId: sql`${digestOwnerDeliveries.runId}` } });
        const [delivery] = await tx.select().from(digestOwnerDeliveries).where(and(eq(digestOwnerDeliveries.runId, run.id), eq(digestOwnerDeliveries.ownerPersonId, ownerPersonId))).limit(1);
        if (!delivery || delivery.status === "sent") continue;
        const lines = ownerItems.slice(0, 20).map(item => `• ${item.title}${item.dueDate ? ` (due ${item.dueDate})` : ""}`).join("\n");
        await tx.insert(workNotifications).values({
          workspaceId: board.workspaceId, boardId, itemId: ownerItems[0].id, recipientPersonId: ownerPersonId,
          kind: "overdue_digest", digestDate: localDate,
          title: `${ownerItems.length} overdue ${ownerItems.length === 1 ? "item" : "items"}`,
          body: `${board.name}\n${lines}${ownerItems.length > 20 ? `\n…and ${ownerItems.length - 20} more` : ""}`,
        }).onDuplicateKeyUpdate({ set: { itemId: sql`${workNotifications.itemId}` } });
        await tx.update(digestOwnerDeliveries).set({ status: "sent", sentAt: new Date(), itemCount: ownerItems.length })
          .where(eq(digestOwnerDeliveries.id, delivery.id));
      }
      const ownerCount = byOwner.size;
      const overdueCount = overdue.length;
      await tx.update(digestRuns).set({ status: "completed", overdueCount, ownerCount, completedAt: new Date(), error: null }).where(eq(digestRuns.id, run.id));
      return { id: run.id, boardId, localDate, status: "completed" as const, overdueCount, ownerCount, alreadyCompleted: false };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 2000) : "Digest execution failed";
    try {
      await db.insert(digestRuns).values({ boardId, localDate, status: "failed", error: message })
        .onDuplicateKeyUpdate({ set: { status: "failed", error: message } });
    } catch (logError) {
      console.error("[Work] Could not persist failed digest run", logError);
    }
    throw error;
  }
}

export async function executeDigestForTaskUid(taskUid: string) {
  const db = await requireDb();
  const [board] = await db.select().from(workBoards).where(eq(workBoards.digestTaskUid, taskUid)).limit(1);
  if (!board) throw new TRPCError({ code: "NOT_FOUND", message: "No board is linked to this scheduled task" });
  if (!board.digestEnabled) return { boardId: board.id, status: "skipped" as const, reason: "Digest automation is disabled" };
  return executeDigest(board.id);
}

const aiBoardSchema = z.object({
  groups: z.array(z.object({ name: z.string().trim().min(1).max(100), color: z.string().trim().max(32).optional() })).min(2).max(8),
  people: z.array(z.object({ name: z.string().trim().min(1).max(120), role: z.string().trim().min(1).max(120) })).min(1).max(20),
  items: z.array(z.object({
    title: z.string().trim().min(1).max(300), group: z.string().trim().min(1).max(100), owner: z.string().trim().min(1).max(120),
    status: z.string().trim().max(40).optional(), priority: z.string().trim().max(40).optional(),
    startDate: z.string().trim(), dueDate: z.string().trim(), notes: z.string().max(2000).optional(),
  })).min(10).max(20),
});
const normalizeStatus = (value?: string): typeof STATUSES[number] => {
  const normalized = value?.toLowerCase().replace(/[_-]/g, " ").trim();
  return STATUSES.find(status => status.toLowerCase() === normalized) ?? "Not started";
};
const normalizePriority = (value?: string): typeof PRIORITIES[number] => {
  const normalized = value?.toLowerCase().trim();
  return PRIORITIES.find(priority => priority.toLowerCase() === normalized) ?? "Medium";
};

export const workRouter = router({
  home: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace } = await ensureWorkspace(ctx.user.id);
    const boards = await db.select().from(workBoards).where(eq(workBoards.workspaceId, workspace.id)).orderBy(asc(workBoards.id));
    const roster = await db.select({ id: workPeople.id, name: workPeople.name, role: workPeople.role, userId: workPeople.userId }).from(workPeople).where(eq(workPeople.workspaceId, workspace.id)).orderBy(asc(workPeople.id));
    const people = roster.map(({ id, name, role }) => ({ id, name, role }));
    const ownerIdentity = roster.find(person => person.userId === ctx.user.id) ?? null;
    const ownerIdentityOptions = roster.filter(person => person.userId === null || person.userId === ctx.user.id).map(({ id, name, role }) => ({ id, name, role }));
    const inbox = ownerIdentity ? await db.select({ notification: workNotifications, person: workPeople })
      .from(workNotifications).leftJoin(workPeople, eq(workNotifications.recipientPersonId, workPeople.id))
      .where(and(eq(workNotifications.workspaceId, workspace.id), eq(workNotifications.recipientPersonId, ownerIdentity.id)))
      .orderBy(desc(workNotifications.createdAt)).limit(100) : [];
    return {
      workspace,
      boards: boards.map(({ digestTaskUid, ...board }) => ({ ...board, scheduleTaskUid: digestTaskUid ?? undefined })),
      activeBoardId: boards[0]?.id ?? null,
      people,
      ownerIdentity: ownerIdentity ? { id: ownerIdentity.id, name: ownerIdentity.name, role: ownerIdentity.role } : null,
      ownerIdentityOptions,
      inbox: inbox.map(row => ({ ...row.notification, recipient: row.person ? { id: row.person.id, name: row.person.name, role: row.person.role } : null })),
      unreadCount: inbox.filter(row => row.notification.readAt === null).length,
    };
  }),

  board: protectedProcedure.input(z.object({ boardId: intId })).query(async ({ ctx, input }) => {
    const { db, board } = await requireBoard(ctx, input.boardId);
    const [workspace] = await db.select().from(workspaces).where(eq(workspaces.id, board.workspaceId)).limit(1);
    const groups = await db.select().from(workGroups).where(eq(workGroups.boardId, board.id)).orderBy(asc(workGroups.sortOrder), asc(workGroups.id));
    const baseItems = await db.select().from(workItems).where(eq(workItems.boardId, board.id)).orderBy(asc(workItems.sortOrder), asc(workItems.id));
    const columns = await db.select().from(workColumns).where(eq(workColumns.boardId, board.id)).orderBy(asc(workColumns.sortOrder), asc(workColumns.id));
    const values = baseItems.length ? await db.select().from(workCellValues).where(sql`${workCellValues.itemId} in (${sql.join(baseItems.map(item => sql`${item.id}`), sql`, `)})`) : [];
    const cellMap = new Map<number, Record<string, string>>();
    for (const value of values) {
      if (value.value !== null) {
        const itemValues = cellMap.get(value.itemId) ?? {};
        itemValues[String(value.columnId)] = value.value;
        cellMap.set(value.itemId, itemValues);
      }
    }
    const items = baseItems.map(item => ({ ...item, customValues: cellMap.get(item.id) ?? {} }));
    const people = await db.select({ id: workPeople.id, name: workPeople.name, role: workPeople.role }).from(workPeople).where(eq(workPeople.workspaceId, board.workspaceId)).orderBy(asc(workPeople.name));
    const { digestTaskUid, ...boardData } = board;
    return { workspace, board: { ...boardData, scheduleTaskUid: digestTaskUid ?? undefined }, groups, items, columns, people };
  }),

  updateItem: protectedProcedure.input(z.object({
    itemId: intId,
    patch: z.object({
      title: z.string().trim().min(1).max(500).optional(), status: statusSchema.optional(), ownerPersonId: intId.nullable().optional(),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      priority: prioritySchema.optional(), notes: z.string().max(10000).nullable().optional(), groupId: intId.optional(), sortOrder: z.number().int().optional(),
    }).strict().refine(value => Object.keys(value).length > 0, "Provide at least one item field"),
  })).mutation(async ({ ctx, input }) => {
    const { db, item, board } = await authorizedItem(ctx, input.itemId);
    const patch = input.patch;
    if (patch.groupId !== undefined) {
      const [group] = await db.select({ id: workGroups.id }).from(workGroups).where(and(eq(workGroups.id, patch.groupId), eq(workGroups.boardId, board.id))).limit(1);
      if (!group) throw new TRPCError({ code: "BAD_REQUEST", message: "Group does not belong to this board" });
    }
    if (patch.ownerPersonId !== undefined && patch.ownerPersonId !== null) {
      const [person] = await db.select({ id: workPeople.id }).from(workPeople).where(and(eq(workPeople.id, patch.ownerPersonId), eq(workPeople.workspaceId, board.workspaceId))).limit(1);
      if (!person) throw new TRPCError({ code: "BAD_REQUEST", message: "Owner does not belong to this workspace" });
    }
    for (const value of [patch.startDate, patch.dueDate]) if (value && !validDate(value)) throw new TRPCError({ code: "BAD_REQUEST", message: "Date must be a valid YYYY-MM-DD date" });
    await db.transaction(async tx => {
      const [current] = await tx.select().from(workItems).where(eq(workItems.id, item.id)).limit(1).for("update");
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found" });
      const nextStartDate = patch.startDate !== undefined ? patch.startDate : current.startDate;
      const nextDueDate = patch.dueDate !== undefined ? patch.dueDate : current.dueDate;
      if (nextStartDate && nextDueDate && nextDueDate < nextStartDate) throw new TRPCError({ code: "BAD_REQUEST", message: "Due date cannot be earlier than the start date" });
      await tx.update(workItems).set(patch).where(eq(workItems.id, item.id));
      const recipientPersonId = patch.ownerPersonId !== undefined ? patch.ownerPersonId : current.ownerPersonId;
      if (patch.status === "Done" && current.status !== "Done" && board.completionEnabled && recipientPersonId !== null && recipientPersonId !== undefined) {
        await tx.insert(workNotifications).values({
          workspaceId: board.workspaceId, boardId: board.id, itemId: item.id, recipientPersonId,
          kind: "completion", title: "Work item completed", body: `${current.title} was marked Done.`,
        }).onDuplicateKeyUpdate({ set: { itemId: sql`${workNotifications.itemId}` } });
      }
    });
    const [updated] = await db.select().from(workItems).where(eq(workItems.id, item.id)).limit(1);
    const savedValues = await db.select().from(workCellValues).where(eq(workCellValues.itemId, item.id)).limit(500);
    return { ...updated, customValues: Object.fromEntries(savedValues.filter(value => value.value !== null).map(value => [String(value.columnId), value.value!])) };
  }),

  createItem: protectedProcedure.input(z.object({ boardId: intId, groupId: intId, title: z.string().trim().min(1).max(500) })).mutation(async ({ ctx, input }) => {
    const { db, board } = await requireBoard(ctx, input.boardId);
    const [group] = await db.select({ id: workGroups.id }).from(workGroups).where(and(eq(workGroups.id, input.groupId), eq(workGroups.boardId, board.id))).limit(1);
    if (!group) throw new TRPCError({ code: "BAD_REQUEST", message: "Group does not belong to this board" });
    await db.insert(workItems).values({ boardId: board.id, groupId: group.id, title: input.title, sortOrder: 0 });
    const [item] = await db.select().from(workItems).where(and(eq(workItems.boardId, board.id), eq(workItems.groupId, group.id))).orderBy(desc(workItems.id)).limit(1);
    return { ...item, customValues: {} };
  }),

  createGroup: protectedProcedure.input(z.object({ boardId: intId, name: z.string().trim().min(1).max(200), color: z.string().trim().min(1).max(32) })).mutation(async ({ ctx, input }) => {
    const { db, board } = await requireBoard(ctx, input.boardId);
    await db.insert(workGroups).values({ boardId: board.id, name: input.name, color: input.color, sortOrder: 0 });
    const [group] = await db.select().from(workGroups).where(eq(workGroups.boardId, board.id)).orderBy(desc(workGroups.id)).limit(1);
    return group;
  }),
  updateGroup: protectedProcedure.input(z.object({ groupId: intId, patch: z.object({ name: z.string().trim().min(1).max(200).optional(), color: z.string().trim().min(1).max(32).optional(), collapsed: z.boolean().optional(), sortOrder: z.number().int().optional() }).strict().refine(value => Object.keys(value).length > 0) })).mutation(async ({ ctx, input }) => {
    const { db } = await ensureWorkspace(ctx.user.id);
    const [group] = await db.select().from(workGroups).where(eq(workGroups.id, input.groupId)).limit(1);
    if (!group) throw new TRPCError({ code: "NOT_FOUND", message: "Group not found" });
    await requireBoard(ctx, group.boardId);
    await db.update(workGroups).set(input.patch).where(eq(workGroups.id, group.id));
    const [updated] = await db.select().from(workGroups).where(eq(workGroups.id, group.id)).limit(1);
    return updated;
  }),

  createBoard: protectedProcedure.input(z.object({ workspaceId: intId.optional(), name: z.string().trim().min(1).max(200) })).mutation(async ({ ctx, input }) => {
    const { db, workspace } = await requireWorkspace(ctx, input.workspaceId);
    await db.insert(workBoards).values({ workspaceId: workspace.id, name: input.name });
    const [board] = await db.select().from(workBoards).where(eq(workBoards.workspaceId, workspace.id)).orderBy(desc(workBoards.id)).limit(1);
    return board;
  }),
  addColumn: protectedProcedure.input(z.object({ boardId: intId, name: z.string().trim().min(1).max(120), type: z.enum(["text", "number", "date", "status", "person"]), options: optionsSchema.optional() })).mutation(async ({ ctx, input }) => {
    const { db, board } = await requireBoard(ctx, input.boardId);
    if (input.type === "status" && (!input.options || input.options.length === 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "Status columns require at least one label and color option" });
    await db.insert(workColumns).values({ boardId: board.id, name: input.name, type: input.type, options: input.options ?? null, sortOrder: 0 });
    const [column] = await db.select().from(workColumns).where(eq(workColumns.boardId, board.id)).orderBy(desc(workColumns.id)).limit(1);
    return column;
  }),
  deleteColumn: protectedProcedure.input(z.object({ columnId: intId })).mutation(async ({ ctx, input }) => {
    const { db } = await ensureWorkspace(ctx.user.id);
    const [column] = await db.select().from(workColumns).where(eq(workColumns.id, input.columnId)).limit(1);
    if (!column) throw new TRPCError({ code: "NOT_FOUND", message: "Column not found" });
    await requireBoard(ctx, column.boardId);
    await db.transaction(async tx => {
      await tx.delete(workCellValues).where(eq(workCellValues.columnId, column.id));
      await tx.delete(workColumns).where(eq(workColumns.id, column.id));
    });
    return { success: true as const };
  }),
  updateCellValue: protectedProcedure.input(z.object({ itemId: intId, columnId: intId, value: z.string().max(10000).nullable() })).mutation(async ({ ctx, input }) => {
    const { db, item } = await authorizedItem(ctx, input.itemId);
    const [column] = await db.select().from(workColumns).where(and(eq(workColumns.id, input.columnId), eq(workColumns.boardId, item.boardId))).limit(1);
    if (!column) throw new TRPCError({ code: "BAD_REQUEST", message: "Column does not belong to this board" });
    if (input.value === null) {
      await db.delete(workCellValues).where(and(eq(workCellValues.itemId, item.id), eq(workCellValues.columnId, column.id)));
    } else {
      if (column.type === "number" && input.value !== "" && !Number.isFinite(Number(input.value))) throw new TRPCError({ code: "BAD_REQUEST", message: "Value must be numeric" });
      if (column.type === "date" && input.value !== "" && !validDate(input.value)) throw new TRPCError({ code: "BAD_REQUEST", message: "Value must be a valid YYYY-MM-DD date" });
      if (column.type === "person" && input.value !== "") {
        const personId = Number(input.value);
        const [person] = await db.select({ id: workPeople.id }).from(workPeople).where(and(eq(workPeople.id, personId), eq(workPeople.workspaceId, (await requireBoard(ctx, item.boardId)).board.workspaceId))).limit(1);
        if (!person) throw new TRPCError({ code: "BAD_REQUEST", message: "Person does not belong to this workspace" });
      }
      if (column.type === "status" && input.value !== "" && !(column.options ?? []).some(option => option.label === input.value)) throw new TRPCError({ code: "BAD_REQUEST", message: "Value is not one of the configured status labels" });
      await db.insert(workCellValues).values({ itemId: item.id, columnId: column.id, value: input.value })
        .onDuplicateKeyUpdate({ set: { value: input.value } });
    }
    return { success: true as const };
  }),
  updateWebsite: protectedProcedure.input(z.object({ workspaceId: intId, url: z.string().trim().max(2048) })).mutation(async ({ ctx, input }) => {
    const { db, workspace } = await requireWorkspace(ctx, input.workspaceId);
    if (input.url) {
      let parsed: URL;
      try { parsed = new URL(input.url); } catch { throw new TRPCError({ code: "BAD_REQUEST", message: "Website URL must be a valid http: or https: URL, or empty" }); }
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) throw new TRPCError({ code: "BAD_REQUEST", message: "Website URL must use http: or https:, or be empty" });
    }
    await db.update(workspaces).set({ websiteUrl: input.url }).where(eq(workspaces.id, workspace.id));
    const [updated] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id)).limit(1);
    return updated;
  }),
  setAutomation: protectedProcedure.input(z.object({ boardId: intId, completionEnabled: z.boolean().optional(), digestEnabled: z.boolean().optional() }).refine(value => value.completionEnabled !== undefined || value.digestEnabled !== undefined)).mutation(async ({ ctx, input }) => {
    const { db, board } = await requireBoard(ctx, input.boardId);
    const token = sessionTokenFromContext(ctx);
    const enableDigest = input.digestEnabled ?? board.digestEnabled;
    let taskUid = board.digestTaskUid;
    if (input.digestEnabled !== undefined) {
      if (enableDigest) {
        if (taskUid) {
          await updateHeartbeatJob(taskUid, { enable: true }, token);
        } else {
          const created = await createHeartbeatJob({
            name: `agentsplus-overdue-digest-board-${board.id}`,
            cron: DIGEST_CRON,
            path: DIGEST_PATH,
            method: "POST",
            payload: {},
            description: `Daily overdue work digest for ${board.name} at 08:00 Asia/Singapore`,
          }, token);
          taskUid = created.taskUid;
        }
      } else if (taskUid) {
        await updateHeartbeatJob(taskUid, { enable: false }, token);
      }
    }
    const patch: Partial<typeof workBoards.$inferInsert> = {};
    if (input.completionEnabled !== undefined) patch.completionEnabled = input.completionEnabled;
    if (input.digestEnabled !== undefined) patch.digestEnabled = enableDigest;
    if (input.digestEnabled !== undefined && taskUid) patch.digestTaskUid = taskUid;
    await db.update(workBoards).set(patch).where(eq(workBoards.id, board.id));
    const [updated] = await db.select().from(workBoards).where(eq(workBoards.id, board.id)).limit(1);
    const { digestTaskUid, ...boardData } = updated;
    return { ...boardData, scheduleTaskUid: digestTaskUid ?? undefined };
  }),
  runDigestNow: protectedProcedure.input(z.object({ boardId: intId })).mutation(async ({ ctx, input }) => {
    await requireBoard(ctx, input.boardId);
    return executeDigest(input.boardId);
  }),
  digestRuns: protectedProcedure.input(z.object({ boardId: intId })).query(async ({ ctx, input }) => {
    const { db } = await requireBoard(ctx, input.boardId);
    return db.select().from(digestRuns).where(eq(digestRuns.boardId, input.boardId)).orderBy(desc(digestRuns.localDate), desc(digestRuns.startedAt)).limit(30);
  }),
  claimOwnerIdentity: protectedProcedure.input(z.object({ personId: intId.nullable() })).mutation(async ({ ctx, input }) => {
    const { db, workspace } = await ensureWorkspace(ctx.user.id);
    if (input.personId === null) {
      await db.update(workPeople).set({ userId: null }).where(and(eq(workPeople.workspaceId, workspace.id), eq(workPeople.userId, ctx.user.id)));
      return { success: true as const, ownerIdentity: null };
    }
    const ownerIdentity = await db.transaction(async tx => {
      const [target] = await tx.select().from(workPeople)
        .where(and(eq(workPeople.id, input.personId!), eq(workPeople.workspaceId, workspace.id))).limit(1).for("update");
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Owner profile not found" });
      if (target.userId !== null && target.userId !== ctx.user.id) throw new TRPCError({ code: "CONFLICT", message: "That owner profile is already linked to another account" });
      const [current] = await tx.select({ id: workPeople.id }).from(workPeople)
        .where(and(eq(workPeople.workspaceId, workspace.id), eq(workPeople.userId, ctx.user.id))).limit(1);
      if (current && current.id !== target.id) await tx.update(workPeople).set({ userId: null }).where(eq(workPeople.id, current.id));
      if (target.userId === null) await tx.update(workPeople).set({ userId: ctx.user.id })
        .where(and(eq(workPeople.id, target.id), isNull(workPeople.userId)));
      const [claimed] = await tx.select({ id: workPeople.id, name: workPeople.name, role: workPeople.role, userId: workPeople.userId })
        .from(workPeople).where(eq(workPeople.id, target.id)).limit(1);
      if (claimed?.userId !== ctx.user.id) throw new TRPCError({ code: "CONFLICT", message: "That owner profile was claimed by another account" });
      return { id: claimed.id, name: claimed.name, role: claimed.role };
    });
    return { success: true as const, ownerIdentity };
  }),
  markInboxRead: protectedProcedure.input(z.object({ notificationId: intId })).mutation(async ({ ctx, input }) => {
    const { db, workspace } = await ensureWorkspace(ctx.user.id);
    const [notification] = await db.select().from(workNotifications).where(eq(workNotifications.id, input.notificationId)).limit(1);
    if (!notification) throw new TRPCError({ code: "NOT_FOUND", message: "Inbox notification not found" });
    const [member] = await db.select({ id: workspaceMembers.id }).from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, notification.workspaceId), eq(workspaceMembers.userId, ctx.user.id))).limit(1);
    const [ownerIdentity] = await db.select({ id: workPeople.id }).from(workPeople).where(and(eq(workPeople.workspaceId, workspace.id), eq(workPeople.userId, ctx.user.id))).limit(1);
    if (!member || notification.workspaceId !== workspace.id || ownerIdentity?.id !== notification.recipientPersonId) throw new TRPCError({ code: "FORBIDDEN", message: "Inbox access denied" });
    if (notification.readAt === null) await db.update(workNotifications).set({ readAt: new Date() }).where(eq(workNotifications.id, notification.id));
    return { success: true as const };
  }),
  generateBoard: protectedProcedure.input(z.object({ workspaceId: intId.optional(), brief: z.string().trim().min(8).max(1200) })).mutation(async ({ ctx, input }) => {
    const { db, workspace } = await requireWorkspace(ctx, input.workspaceId);
    let response;
    try {
      response = await invokeLLM({
        messages: [
          { role: "system", content: `Return only a JSON object with groups (2-6 name/color objects), people (name/role objects), and 10-20 items. Each item has title, group, owner, status, priority, startDate, dueDate, notes. Assign every item to a group and person. Use status labels exactly: ${STATUSES.join(", ")}; priority labels exactly: ${PRIORITIES.join(", ")}. All dates must be valid YYYY-MM-DD dates on or after ${getSingaporeDate()}, with realistic sequencing. Make names/roles plausible and all dates future or today.` },
          { role: "user", content: input.brief },
        ],
        maxTokens: 5000,
      });
      const rawContent = response.choices?.[0]?.message?.content;
      const content = typeof rawContent === "string" ? rawContent : Array.isArray(rawContent) ? rawContent.flatMap(part => part.type === "text" ? [part.text] : []).join("\n") : "";
      if (!content.trim()) throw new Error("AI returned no usable text");
      const unfenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      const jsonStart = unfenced.indexOf("{");
      const jsonEnd = unfenced.lastIndexOf("}");
      if (jsonStart < 0 || jsonEnd < jsonStart) throw new Error("AI did not return a JSON object");
      const parsed = aiBoardSchema.parse(JSON.parse(unfenced.slice(jsonStart, jsonEnd + 1)));
      const today = getSingaporeDate();
      for (const task of parsed.items) {
        if (!validDate(task.startDate) || !validDate(task.dueDate) || task.startDate < today || task.dueDate < today || task.dueDate < task.startDate) {
          throw new Error("AI output contained invalid or past dates");
        }
        if (!parsed.groups.some(group => group.name.toLowerCase() === task.group.toLowerCase())) throw new Error("AI output referenced an unknown group");
        if (!parsed.people.some(person => person.name.toLowerCase() === task.owner.toLowerCase())) throw new Error("AI output referenced an unknown owner");
      }
      const cleanTitle = input.brief.slice(0, 160);
      const created = await db.transaction(async tx => {
        await tx.insert(workBoards).values({ workspaceId: workspace.id, name: cleanTitle });
        const [board] = await tx.select().from(workBoards).where(eq(workBoards.workspaceId, workspace.id)).orderBy(desc(workBoards.id)).limit(1);
        if (!board) throw new Error("Generated board was not created");
        const peopleByName = new Map<string, number>();
        for (const person of parsed.people) {
          await tx.insert(workPeople).values({ workspaceId: workspace.id, name: person.name, role: person.role });
          const [savedPerson] = await tx.select({ id: workPeople.id }).from(workPeople).where(and(eq(workPeople.workspaceId, workspace.id), eq(workPeople.name, person.name))).orderBy(desc(workPeople.id)).limit(1);
          if (!savedPerson) throw new Error("Generated person could not be saved");
          peopleByName.set(person.name.toLowerCase(), savedPerson.id);
        }
        const groupByName = new Map<string, number>();
        const savedGroups = [];
        for (let i = 0; i < parsed.groups.length; i++) {
          const group = parsed.groups[i];
          const color = /^#[0-9a-f]{6}$/i.test(group.color ?? "") ? group.color! : COLORS[i % COLORS.length];
          await tx.insert(workGroups).values({ boardId: board.id, name: group.name, color, sortOrder: i });
          const [savedGroup] = await tx.select().from(workGroups).where(and(eq(workGroups.boardId, board.id), eq(workGroups.name, group.name))).orderBy(desc(workGroups.id)).limit(1);
          if (!savedGroup) throw new Error("Generated group could not be saved");
          groupByName.set(group.name.toLowerCase(), savedGroup.id);
          savedGroups.push(savedGroup);
        }
        for (let i = 0; i < parsed.items.length; i++) {
          const task = parsed.items[i];
          const groupId = groupByName.get(task.group.toLowerCase());
          const ownerPersonId = peopleByName.get(task.owner.toLowerCase());
          if (!groupId || !ownerPersonId) throw new Error("Generated item references missing data");
          await tx.insert(workItems).values({ boardId: board.id, groupId, title: task.title, status: normalizeStatus(task.status), priority: normalizePriority(task.priority), ownerPersonId, startDate: task.startDate, dueDate: task.dueDate, notes: task.notes ?? null, sortOrder: i });
        }
        const savedItems = await tx.select().from(workItems).where(eq(workItems.boardId, board.id)).orderBy(asc(workItems.sortOrder)).limit(20);
        return { board, groups: savedGroups, items: savedItems };
      });
      return created;
    } catch (error) {
      console.error("[Work] AI board generation failed", error);
      throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? `Could not generate board: ${error.message}` : "Could not generate a valid board" });
    }
  }),

  deleteItem: protectedProcedure.input(z.object({ itemId: intId })).mutation(async ({ ctx, input }) => {
    const { db, item } = await authorizedItem(ctx, input.itemId);
    await db.transaction(async tx => {
      await tx.delete(workCellValues).where(eq(workCellValues.itemId, item.id));
      await tx.delete(workItems).where(eq(workItems.id, item.id));
    });
    return { success: true as const };
  }),
  deleteGroup: protectedProcedure.input(z.object({ groupId: intId, deleteItems: z.boolean().default(false) })).mutation(async ({ ctx, input }) => {
    const { db } = await ensureWorkspace(ctx.user.id);
    const [group] = await db.select().from(workGroups).where(eq(workGroups.id, input.groupId)).limit(1);
    if (!group) throw new TRPCError({ code: "NOT_FOUND", message: "Group not found" });
    await requireBoard(ctx, group.boardId);
    const items = await db.select({ id: workItems.id }).from(workItems).where(eq(workItems.groupId, group.id));
    if (items.length && !input.deleteItems) throw new TRPCError({ code: "BAD_REQUEST", message: "Group contains items; set deleteItems to true to delete them" });
    await db.transaction(async tx => {
      for (const item of items) {
        await tx.delete(workCellValues).where(eq(workCellValues.itemId, item.id));
        await tx.delete(workNotifications).where(eq(workNotifications.itemId, item.id));
        await tx.delete(workItems).where(eq(workItems.id, item.id));
      }
      await tx.delete(workGroups).where(eq(workGroups.id, group.id));
    });
    return { success: true as const };
  }),
  deleteBoard: protectedProcedure.input(z.object({ boardId: intId })).mutation(async ({ ctx, input }) => {
    const { db, board } = await requireBoard(ctx, input.boardId);
    await db.transaction(async tx => {
      const items = await tx.select({ id: workItems.id }).from(workItems).where(eq(workItems.boardId, board.id));
      const runs = await tx.select({ id: digestRuns.id }).from(digestRuns).where(eq(digestRuns.boardId, board.id));
      for (const item of items) await tx.delete(workCellValues).where(eq(workCellValues.itemId, item.id));
      for (const item of items) await tx.delete(workNotifications).where(eq(workNotifications.itemId, item.id));
      for (const run of runs) await tx.delete(digestOwnerDeliveries).where(eq(digestOwnerDeliveries.runId, run.id));
      await tx.delete(workItems).where(eq(workItems.boardId, board.id));
      await tx.delete(workGroups).where(eq(workGroups.boardId, board.id));
      await tx.delete(workColumns).where(eq(workColumns.boardId, board.id));
      await tx.delete(digestRuns).where(eq(digestRuns.boardId, board.id));
      await tx.delete(workNotifications).where(eq(workNotifications.boardId, board.id));
      await tx.delete(workBoards).where(eq(workBoards.id, board.id));
    });
    return { success: true as const };
  }),
});
