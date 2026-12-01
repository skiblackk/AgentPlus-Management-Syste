import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  TASK_STATUSES,
  departments,
  employeeProfiles,
  tasks,
  users,
} from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import { actor } from "./business";
import { has } from "./access";
import type { TrpcContext } from "./_core/context";

async function reportsActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "tasks") && !has(membership.access, "employees") && !has(membership.access, "departments")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to HR reports." });
  }
  return membership;
}

function isAdminOrManager(role: string): boolean {
  return role === "owner" || role === "admin" || role === "project_manager";
}

const today = (): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore" }).format(new Date());

const isOverdue = (task: { dueDate?: string | null; status: string }): boolean =>
  Boolean(task.dueDate && String(task.dueDate) < today() && !["completed", "rejected"].includes(task.status));

export const hrReportsRouter = router({
  /** Department task stats: totals, by status, overdue count. */
  departmentStats: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, userId, role } = await reportsActor(ctx);
    const manager = isAdminOrManager(role);
    const deptRows = await db
      .select()
      .from(departments)
      .where(eq(departments.workspaceId, workspace.id))
      .orderBy(asc(departments.name));
    const taskRows = await db
      .select()
      .from(tasks)
      .where(eq(tasks.workspaceId, workspace.id));
    // Employees only see their own tasks.
    const scoped = manager ? taskRows : taskRows.filter(t => t.assignedUserId === userId);

    const byDept = new Map<number | null, typeof taskRows>();
    for (const t of scoped) {
      const key = t.departmentId ?? null;
      if (!byDept.has(key)) byDept.set(key, []);
      byDept.get(key)!.push(t);
    }

    type DeptStat = { departmentId: number | null; departmentName: string; total: number; byStatus: Record<string, number>; overdue: number; completed: number };
    const result: DeptStat[] = deptRows.map(d => {
      const list = byDept.get(d.id) ?? [];
      const byStatus: Record<string, number> = {};
      for (const s of TASK_STATUSES) byStatus[s] = 0;
      for (const t of list) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
      return {
        departmentId: d.id,
        departmentName: d.name,
        total: list.length,
        byStatus,
        overdue: list.filter(isOverdue).length,
        completed: byStatus.completed ?? 0,
      };
    });
    const unassigned = byDept.get(null) ?? [];
    if (unassigned.length > 0) {
      const byStatus: Record<string, number> = {};
      for (const s of TASK_STATUSES) byStatus[s] = 0;
      for (const t of unassigned) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
      result.push({
        departmentId: null,
        departmentName: "Unassigned",
        total: unassigned.length,
        byStatus,
        overdue: unassigned.filter(isOverdue).length,
        completed: byStatus.completed ?? 0,
      });
    }
    return result;
  }),

  /** Employee workload: assigned task counts by status + overdue. */
  employeeWorkload: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, userId, role } = await reportsActor(ctx);
    const manager = isAdminOrManager(role);
    const profiles = await db
      .select({ profile: employeeProfiles, user: users })
      .from(employeeProfiles)
      .innerJoin(users, eq(users.id, employeeProfiles.userId))
      .where(eq(employeeProfiles.workspaceId, workspace.id))
      .orderBy(asc(users.name));
    const taskRows = await db
      .select()
      .from(tasks)
      .where(eq(tasks.workspaceId, workspace.id));
    const scopedTasks = manager ? taskRows : taskRows.filter(t => t.assignedUserId === userId);

    return profiles
      .filter(p => manager || p.profile.userId === userId)
      .map(p => {
        const list = scopedTasks.filter(t => t.assignedUserId === p.profile.userId);
        const byStatus: Record<string, number> = {};
        for (const s of TASK_STATUSES) byStatus[s] = 0;
        for (const t of list) byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
        return {
          userId: p.profile.userId,
          employeeId: p.profile.id,
          name: p.user.name ?? p.user.email ?? "Member",
          email: p.user.email,
          jobTitle: p.profile.jobTitle,
          employmentStatus: p.profile.employmentStatus,
          total: list.length,
          byStatus,
          overdue: list.filter(isOverdue).length,
          completed: byStatus.completed ?? 0,
        };
      });
  }),

  /** Overdue tasks list. */
  overdueTasks: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, userId, role } = await reportsActor(ctx);
    const manager = isAdminOrManager(role);
    const rows = await db
      .select({ task: tasks, assignee: users, department: departments })
      .from(tasks)
      .leftJoin(users, eq(users.id, tasks.assignedUserId))
      .leftJoin(departments, eq(departments.id, tasks.departmentId))
      .where(eq(tasks.workspaceId, workspace.id))
      .orderBy(asc(tasks.dueDate));
    return rows
      .filter(r => isOverdue(r.task))
      .filter(r => (manager ? true : r.task.assignedUserId === userId))
      .map(r => ({
        ...r.task,
        assigneeName: r.assignee?.name ?? r.assignee?.email ?? null,
        departmentName: r.department?.name ?? null,
      }));
  }),

  constants: protectedProcedure.query(() => ({ statuses: TASK_STATUSES })),
});
