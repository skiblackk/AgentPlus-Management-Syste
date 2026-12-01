import { TRPCError } from "@trpc/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { departments, employeeProfiles, users, workspaceMembers } from "../drizzle/schema";
import { getDb } from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { actor, audit, logActivity } from "./business";
import { has } from "./access";
import type { TrpcContext } from "./_core/context";

async function departmentsActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "departments")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the Departments module." });
  }
  return membership;
}

function isAdmin(role: string): boolean {
  return role === "owner" || role === "admin";
}

const intId = z.number().int().positive();
const nameSchema = z.string().trim().min(2).max(120);

export const departmentsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace } = await departmentsActor(ctx);
    const rows = await db
      .select({ department: departments, manager: users })
      .from(departments)
      .leftJoin(users, eq(users.id, departments.managerUserId))
      .where(eq(departments.workspaceId, workspace.id))
      .orderBy(asc(departments.name));
    return rows.map(row => ({
      ...row.department,
      managerName: row.manager?.name ?? row.manager?.email ?? null,
      managerEmail: row.manager?.email ?? null,
    }));
  }),

  get: protectedProcedure
    .input(z.object({ id: intId }))
    .query(async ({ ctx, input }) => {
      const { db, workspace } = await departmentsActor(ctx);
      const [row] = await db
        .select({ department: departments, manager: users })
        .from(departments)
        .leftJoin(users, eq(users.id, departments.managerUserId))
        .where(and(eq(departments.id, input.id), eq(departments.workspaceId, workspace.id)))
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Department not found." });
      return { ...row.department, managerName: row.manager?.name ?? row.manager?.email ?? null, managerEmail: row.manager?.email ?? null };
    }),

  create: protectedProcedure
    .input(z.object({ name: nameSchema, managerUserId: z.number().int().positive().optional() }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await departmentsActor(ctx);
      if (!isAdmin(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only administrators can create departments." });
      }
      const [existing] = await db
        .select({ id: departments.id })
        .from(departments)
        .where(and(eq(departments.workspaceId, workspace.id), eq(departments.name, input.name)))
        .limit(1);
      if (existing) {
        throw new TRPCError({ code: "CONFLICT", message: "A department with that name already exists." });
      }
      const result = await db.insert(departments).values({
        workspaceId: workspace.id,
        name: input.name,
        managerUserId: input.managerUserId ?? null,
      });
      const id = Number(result[0].insertId);
      await logActivity(db, workspace.id, userId, "department.create", `Created department ${input.name}`, { entityType: "department", entityId: id });
      await audit(db, workspace.id, userId, "department.create", "department", id, { name: input.name, managerUserId: input.managerUserId ?? null });
      return { id };
    }),

  update: protectedProcedure
    .input(z.object({ id: intId, name: nameSchema.optional(), managerUserId: z.number().int().positive().nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await departmentsActor(ctx);
      if (!isAdmin(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only administrators can edit departments." });
      }
      const [dept] = await db
        .select()
        .from(departments)
        .where(and(eq(departments.id, input.id), eq(departments.workspaceId, workspace.id)))
        .limit(1);
      if (!dept) throw new TRPCError({ code: "NOT_FOUND", message: "Department not found." });
      if (input.name && input.name !== dept.name) {
        const [dup] = await db
          .select({ id: departments.id })
          .from(departments)
          .where(and(eq(departments.workspaceId, workspace.id), eq(departments.name, input.name)))
          .limit(1);
        if (dup) throw new TRPCError({ code: "CONFLICT", message: "A department with that name already exists." });
      }
      const patch: Record<string, unknown> = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.managerUserId !== undefined) patch.managerUserId = input.managerUserId;
      if (Object.keys(patch).length) {
        await db.update(departments).set(patch).where(eq(departments.id, dept.id));
      }
      await logActivity(db, workspace.id, userId, "department.update", `Updated department #${dept.id}`, { entityType: "department", entityId: dept.id });
      await audit(db, workspace.id, userId, "department.update", "department", dept.id, patch);
      return { ok: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: intId }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await departmentsActor(ctx);
      if (!isAdmin(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only administrators can delete departments." });
      }
      const [dept] = await db
        .select()
        .from(departments)
        .where(and(eq(departments.id, input.id), eq(departments.workspaceId, workspace.id)))
        .limit(1);
      if (!dept) throw new TRPCError({ code: "NOT_FOUND", message: "Department not found." });
      await db.delete(departments).where(eq(departments.id, dept.id));
      await logActivity(db, workspace.id, userId, "department.delete", `Deleted department ${dept.name}`, { entityType: "department", entityId: dept.id });
      await audit(db, workspace.id, userId, "department.delete", "department", dept.id, { name: dept.name });
      return { ok: true };
    }),

  members: protectedProcedure
    .input(z.object({ id: intId }))
    .query(async ({ ctx, input }) => {
      const { db, workspace } = await departmentsActor(ctx);
      const [dept] = await db
        .select()
        .from(departments)
        .where(and(eq(departments.id, input.id), eq(departments.workspaceId, workspace.id)))
        .limit(1);
      if (!dept) throw new TRPCError({ code: "NOT_FOUND", message: "Department not found." });
      const memberRows = await db
        .select({ profile: employeeProfiles, user: users, member: workspaceMembers })
        .from(employeeProfiles)
        .innerJoin(users, eq(users.id, employeeProfiles.userId))
        .leftJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, employeeProfiles.workspaceId), eq(workspaceMembers.userId, employeeProfiles.userId)))
        .where(and(eq(employeeProfiles.workspaceId, workspace.id), eq(employeeProfiles.departmentId, input.id)))
        .orderBy(asc(users.name));
      return {
        department: dept,
        members: memberRows.map(row => ({
          userId: row.user.id,
          name: row.user.name ?? row.user.email ?? "Member",
          email: row.user.email,
          title: row.profile.jobTitle ?? row.member?.title ?? null,
          role: row.member?.role ?? "staff",
          employmentStatus: row.profile.employmentStatus,
        })),
      };
    }),

  eligibleManagers: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace } = await departmentsActor(ctx);
    const rows = await db
      .select({ member: workspaceMembers, user: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspace.id))
      .orderBy(asc(users.name));
    return rows
      .filter(row => row.member.role === "owner" || row.member.role === "admin" || row.member.role === "project_manager")
      .map(row => ({ userId: row.user.id, name: row.user.name ?? row.user.email ?? "Member", email: row.user.email, role: row.member.role }));
  }),
});