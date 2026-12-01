import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  taskAttachments,
  taskComments,
  tasks,
  users,
  workspaceMembers,
} from "../drizzle/schema";
import { getDb } from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { actor, audit, logActivity, notify } from "./business";
import { has } from "./access";
import type { TrpcContext } from "./_core/context";

async function tasksActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "tasks")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the Tasks module." });
  }
  return membership;
}

function isAdminOrManager(role: string): boolean {
  return role === "owner" || role === "admin" || role === "project_manager";
}

function isAdmin(role: string): boolean {
  return role === "owner" || role === "admin";
}

const intId = z.number().int().positive();
const optionalDate = z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).optional().nullable();
const priorityEnum = z.enum(TASK_PRIORITIES);
const statusEnum = z.enum(TASK_STATUSES);

export const tasksRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        status: statusEnum.optional(),
        priority: priorityEnum.optional(),
        assignedUserId: z.number().int().positive().optional(),
        departmentId: z.number().int().positive().optional(),
        search: z.string().trim().max(120).optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const conditions = [eq(tasks.workspaceId, workspace.id)];
      if (input.status) conditions.push(eq(tasks.status, input.status));
      if (input.priority) conditions.push(eq(tasks.priority, input.priority));
      if (input.assignedUserId) conditions.push(eq(tasks.assignedUserId, input.assignedUserId));
      if (input.departmentId) conditions.push(eq(tasks.departmentId, input.departmentId));
      const rows = await db
        .select({ task: tasks, assignee: users, creator: users })
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assignedUserId))
        .where(and(...conditions))
        .orderBy(desc(tasks.createdAt));
      const search = input.search?.toLowerCase();
      // Employees (non-managers) only see tasks assigned to them unless they have broader access.
      const manager = isAdminOrManager(role);
      return rows
        .filter(row => {
          if (!manager && row.task.assignedUserId !== userId) return false;
          if (!search) return true;
          const title = (row.task.title ?? "").toLowerCase();
          const desc = (row.task.description ?? "").toLowerCase();
          const assignee = (row.assignee?.name ?? "").toLowerCase();
          return title.includes(search) || desc.includes(search) || assignee.includes(search);
        })
        .map(row => ({
          ...row.task,
          assigneeName: row.assignee?.name ?? row.assignee?.email ?? null,
          assigneeEmail: row.assignee?.email ?? null,
        }));
    }),

  get: protectedProcedure
    .input(z.object({ id: intId }))
    .query(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const [row] = await db
        .select({ task: tasks, assignee: users })
        .from(tasks)
        .leftJoin(users, eq(users.id, tasks.assignedUserId))
        .where(and(eq(tasks.id, input.id), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found." });
      const manager = isAdminOrManager(role);
      if (!manager && row.task.assignedUserId !== userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot view this task." });
      }
      const comments = await db
        .select({ comment: taskComments, author: users })
        .from(taskComments)
        .innerJoin(users, eq(users.id, taskComments.authorUserId))
        .where(eq(taskComments.taskId, row.task.id))
        .orderBy(asc(taskComments.createdAt));
      const attachments = await db
        .select()
        .from(taskAttachments)
        .where(eq(taskAttachments.taskId, row.task.id))
        .orderBy(asc(taskAttachments.createdAt));
      return {
        ...row.task,
        assigneeName: row.assignee?.name ?? row.assignee?.email ?? null,
        assigneeEmail: row.assignee?.email ?? null,
        comments: comments.map(c => ({
          ...c.comment,
          authorName: c.author.name ?? c.author.email ?? "Member",
        })),
        attachments,
      };
    }),

  create: protectedProcedure
    .input(
      z.object({
        title: z.string().trim().min(2).max(240),
        description: z.string().trim().max(10000).optional().nullable(),
        assignedUserId: z.number().int().positive().optional().nullable(),
        departmentId: z.number().int().positive().optional().nullable(),
        priority: priorityEnum.optional(),
        status: statusEnum.optional(),
        startDate: optionalDate,
        dueDate: optionalDate,
        completionNotes: z.string().trim().max(5000).optional().nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      if (!isAdminOrManager(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only managers can create tasks." });
      }
      const result = await db.insert(tasks).values({
        workspaceId: workspace.id,
        title: input.title,
        description: input.description ?? null,
        assignedUserId: input.assignedUserId ?? null,
        createdBy: userId,
        departmentId: input.departmentId ?? null,
        priority: input.priority ?? "medium",
        status: input.status ?? "not_started",
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        completionNotes: input.completionNotes ?? null,
      });
      const id = Number(result[0].insertId);
      await logActivity(db, workspace.id, userId, "task.create", `Created task ${input.title}`, { entityType: "task", entityId: id });
      await audit(db, workspace.id, userId, "task.create", "task", id, { title: input.title, assignedUserId: input.assignedUserId ?? null });
      if (input.assignedUserId && input.assignedUserId !== userId) {
        await notify(db, workspace.id, "task", "Task assigned", `You were assigned: ${input.title}`, `/tasks`, { actorUserId: userId, recipientUserId: input.assignedUserId });
      }
      return { id };
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: intId,
        title: z.string().trim().min(2).max(240).optional(),
        description: z.string().trim().max(10000).optional().nullable(),
        assignedUserId: z.number().int().positive().nullable().optional(),
        departmentId: z.number().int().positive().nullable().optional(),
        priority: priorityEnum.optional(),
        status: statusEnum.optional(),
        startDate: optionalDate,
        dueDate: optionalDate,
        completionNotes: z.string().trim().max(5000).optional().nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const [task] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, input.id), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found." });
      const manager = isAdminOrManager(role);
      if (!manager && task.assignedUserId !== userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot edit this task." });
      }
      // Employees may only update status/completionNotes on their own tasks.
      const patch: Record<string, unknown> = {};
      if (manager) {
        if (input.title !== undefined) patch.title = input.title;
        if (input.description !== undefined) patch.description = input.description;
        if (input.assignedUserId !== undefined) patch.assignedUserId = input.assignedUserId;
        if (input.departmentId !== undefined) patch.departmentId = input.departmentId;
        if (input.priority !== undefined) patch.priority = input.priority;
        if (input.startDate !== undefined) patch.startDate = input.startDate;
        if (input.dueDate !== undefined) patch.dueDate = input.dueDate;
      }
      if (input.status !== undefined) patch.status = input.status;
      if (input.completionNotes !== undefined) patch.completionNotes = input.completionNotes;
      if (Object.keys(patch).length) {
        await db.update(tasks).set(patch).where(eq(tasks.id, task.id));
      }
      await logActivity(db, workspace.id, userId, "task.update", `Updated task #${task.id}`, { entityType: "task", entityId: task.id });
      await audit(db, workspace.id, userId, "task.update", "task", task.id, patch);
      if (input.assignedUserId && input.assignedUserId !== task.assignedUserId && input.assignedUserId !== userId) {
        await notify(db, workspace.id, "task", "Task assigned", `You were assigned: ${task.title}`, `/tasks`, { actorUserId: userId, recipientUserId: input.assignedUserId });
      }
      if (input.status !== undefined && input.status !== task.status) {
        const recipient = task.assignedUserId && task.assignedUserId !== userId ? task.assignedUserId : (task.createdBy && task.createdBy !== userId ? task.createdBy : null);
        if (recipient) {
          await notify(db, workspace.id, "task", "Task status updated", `${task.title}: ${task.status.replace(/_/g, " ")} → ${input.status.replace(/_/g, " ")}`, `/tasks`, { actorUserId: userId, recipientUserId: recipient });
        }
      }
      return { ok: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: intId }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      if (!isAdminOrManager(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only managers can delete tasks." });
      }
      const [task] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, input.id), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found." });
      await db.delete(taskComments).where(eq(taskComments.taskId, task.id));
      await db.delete(taskAttachments).where(eq(taskAttachments.taskId, task.id));
      await db.delete(tasks).where(eq(tasks.id, task.id));
      await logActivity(db, workspace.id, userId, "task.delete", `Deleted task ${task.title}`, { entityType: "task", entityId: task.id });
      await audit(db, workspace.id, userId, "task.delete", "task", task.id, { title: task.title });
      return { ok: true };
    }),

  addComment: protectedProcedure
    .input(z.object({ taskId: intId, body: z.string().trim().min(1).max(5000) }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const [task] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, input.taskId), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found." });
      const manager = isAdminOrManager(role);
      if (!manager && task.assignedUserId !== userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot comment on this task." });
      }
      const result = await db.insert(taskComments).values({
        taskId: task.id,
        authorUserId: userId,
        body: input.body,
      });
      const id = Number(result[0].insertId);
      await logActivity(db, workspace.id, userId, "task.comment", `Commented on task #${task.id}`, { entityType: "task", entityId: task.id });
      return { id };
    }),

  deleteComment: protectedProcedure
    .input(z.object({ id: intId }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const [comment] = await db
        .select({ comment: taskComments, task: tasks })
        .from(taskComments)
        .innerJoin(tasks, eq(tasks.id, taskComments.taskId))
        .where(and(eq(taskComments.id, input.id), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!comment) throw new TRPCError({ code: "NOT_FOUND", message: "Comment not found." });
      if (comment.comment.authorUserId !== userId && !isAdmin(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot delete this comment." });
      }
      await db.delete(taskComments).where(eq(taskComments.id, comment.comment.id));
      return { ok: true };
    }),

  addAttachment: protectedProcedure
    .input(
      z.object({
        taskId: intId,
        fileName: z.string().trim().min(1).max(255),
        mimeType: z.string().trim().max(120).optional().nullable(),
        sizeBytes: z.number().int().nonnegative().optional().nullable(),
        data: z.string().max(10_000_000).optional().nullable(),
        url: z.string().max(2048).optional().nullable(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const [task] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, input.taskId), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!task) throw new TRPCError({ code: "NOT_FOUND", message: "Task not found." });
      const manager = isAdminOrManager(role);
      if (!manager && task.assignedUserId !== userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot attach files to this task." });
      }
      const result = await db.insert(taskAttachments).values({
        taskId: task.id,
        fileName: input.fileName,
        mimeType: input.mimeType ?? null,
        sizeBytes: input.sizeBytes ?? null,
        data: input.data ?? null,
        url: input.url ?? null,
        createdBy: userId,
      });
      const id = Number(result[0].insertId);
      await logActivity(db, workspace.id, userId, "task.attachment", `Attached ${input.fileName} to task #${task.id}`, { entityType: "task", entityId: task.id });
      return { id };
    }),

  deleteAttachment: protectedProcedure
    .input(z.object({ id: intId }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await tasksActor(ctx);
      const [att] = await db
        .select({ attachment: taskAttachments, task: tasks })
        .from(taskAttachments)
        .innerJoin(tasks, eq(tasks.id, taskAttachments.taskId))
        .where(and(eq(taskAttachments.id, input.id), eq(tasks.workspaceId, workspace.id)))
        .limit(1);
      if (!att) throw new TRPCError({ code: "NOT_FOUND", message: "Attachment not found." });
      if (att.attachment.createdBy !== userId && !isAdmin(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "You cannot delete this attachment." });
      }
      await db.delete(taskAttachments).where(eq(taskAttachments.id, att.attachment.id));
      return { ok: true };
    }),

  constants: protectedProcedure.query(() => ({
    statuses: TASK_STATUSES,
    priorities: TASK_PRIORITIES,
  })),
});