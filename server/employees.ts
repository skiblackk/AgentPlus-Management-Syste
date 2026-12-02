import { TRPCError } from "@trpc/server";
import { randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  EMPLOYMENT_STATUSES,
  departments,
  employeeProfiles,
  users,
  workspaceMembers,
} from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import { actor, audit, logActivity } from "./business";
import { has } from "./access";
import type { TrpcContext } from "./_core/context";

async function employeesActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "employees")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the Employees module." });
  }
  return membership;
}

/** Only the owner and administrators change employee records. Managers have view-only access. */
function canManageEmployees(role: string): boolean {
  return role === "owner" || role === "admin";
}

function manageDenied(action: "add" | "edit" | "deactivate") {
  return new TRPCError({
    code: "FORBIDDEN",
    message: `Only the owner or an administrator can ${action} employees. Managers have view-only access.`,
  });
}

const intId = z.number().int().positive();
const optionalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable();
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const employeesRouter = router({
  list: protectedProcedure
    .input(
      z.object({
        search: z.string().trim().max(120).optional(),
        departmentId: z.number().int().positive().optional(),
        status: z.enum(EMPLOYMENT_STATUSES).optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const { db, workspace } = await employeesActor(ctx);
      const conditions = [eq(employeeProfiles.workspaceId, workspace.id)];
      if (input.departmentId) conditions.push(eq(employeeProfiles.departmentId, input.departmentId));
      if (input.status) conditions.push(eq(employeeProfiles.employmentStatus, input.status));
      const rows = await db
        .select({ profile: employeeProfiles, user: users, department: departments })
        .from(employeeProfiles)
        .innerJoin(users, eq(users.id, employeeProfiles.userId))
        .leftJoin(departments, eq(departments.id, employeeProfiles.departmentId))
        .where(and(...conditions))
        .orderBy(asc(users.name));
      const search = input.search?.toLowerCase();
      return rows
        .filter(row => {
          if (!search) return true;
          const name = (row.user.name ?? "").toLowerCase();
          const email = (row.user.email ?? "").toLowerCase();
          const code = (row.profile.employeeCode ?? "").toLowerCase();
          const title = (row.profile.jobTitle ?? "").toLowerCase();
          return name.includes(search) || email.includes(search) || code.includes(search) || title.includes(search);
        })
        .map(row => ({
          ...row.profile,
          name: row.user.name ?? row.user.email ?? "Member",
          email: row.user.email,
          departmentName: row.department?.name ?? null,
        }));
    }),

  get: protectedProcedure
    .input(z.object({ id: intId }))
    .query(async ({ ctx, input }) => {
      const { db, workspace } = await employeesActor(ctx);
      const [row] = await db
        .select({ profile: employeeProfiles, user: users, department: departments, member: workspaceMembers })
        .from(employeeProfiles)
        .innerJoin(users, eq(users.id, employeeProfiles.userId))
        .leftJoin(departments, eq(departments.id, employeeProfiles.departmentId))
        .leftJoin(workspaceMembers, and(eq(workspaceMembers.workspaceId, employeeProfiles.workspaceId), eq(workspaceMembers.userId, employeeProfiles.userId)))
        .where(and(eq(employeeProfiles.id, input.id), eq(employeeProfiles.workspaceId, workspace.id)))
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Employee not found." });
      return {
        ...row.profile,
        name: row.user.name ?? row.user.email ?? "Member",
        email: row.user.email,
        role: row.member?.role ?? "staff",
        title: row.member?.title ?? null,
        departmentName: row.department?.name ?? null,
      };
    }),

  /** Workspace members this person can link an employee profile to. Readable with employees access only. */
  members: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace } = await employeesActor(ctx);
    const rows = await db
      .select({ member: workspaceMembers, user: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspace.id))
      .orderBy(asc(users.name));
    return rows.map(row => ({
      userId: row.user.id,
      name: row.user.name ?? row.user.email ?? "Member",
      email: row.user.email,
      role: row.member.role,
    }));
  }),

  create: protectedProcedure
    .input(
      z.object({
        /** Link an existing workspace member… */
        userId: intId.optional(),
        /** …or name a new person, who joins the workspace with this email. */
        name: z.string().trim().min(2).max(120).optional(),
        email: z
          .string()
          .trim()
          .max(320)
          .refine(value => EMAIL_PATTERN.test(value), "Enter a valid email address")
          .optional(),
        employeeCode: z.string().trim().max(40).optional().nullable(),
        phone: z.string().trim().max(40).optional().nullable(),
        photoUrl: z.string().max(2_000_000).optional().nullable(),
        departmentId: z.number().int().positive().optional().nullable(),
        jobTitle: z.string().trim().max(120).optional().nullable(),
        reportingManagerUserId: z.number().int().positive().optional().nullable(),
        dateJoined: optionalDate,
        employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await employeesActor(ctx);
      if (!canManageEmployees(role)) {
        throw manageDenied("add");
      }

      let targetUserId: number;
      if (input.userId) {
        const [member] = await db
          .select()
          .from(workspaceMembers)
          .where(and(eq(workspaceMembers.workspaceId, workspace.id), eq(workspaceMembers.userId, input.userId)))
          .limit(1);
        if (!member) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "That user is not a member of this workspace." });
        }
        targetUserId = input.userId;
      } else {
        if (!input.name || !input.email) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a workspace member, or enter the new employee's name and email." });
        }
        const email = input.email.trim().toLowerCase();
        const [existingUser] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
        if (existingUser) {
          targetUserId = existingUser.id;
        } else {
          try {
            const created = await db.insert(users).values({
              openId: `acct_${randomBytes(16).toString("hex")}`,
              name: input.name.trim(),
              email,
              loginMethod: "email",
              role: "user",
            });
            targetUserId = Number(created[0].insertId);
          } catch {
            // A concurrent request took the email first; link that account instead.
            const [raced] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
            if (!raced) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "That employee could not be created." });
            targetUserId = raced.id;
          }
        }
        // Enroll them in the workspace so their profile, tasks and messages resolve.
        await db
          .insert(workspaceMembers)
          .values({ workspaceId: workspace.id, userId: targetUserId, role: "staff" })
          .onDuplicateKeyUpdate({ set: { userId: targetUserId } });
      }

      const [existing] = await db
        .select({ id: employeeProfiles.id })
        .from(employeeProfiles)
        .where(and(eq(employeeProfiles.workspaceId, workspace.id), eq(employeeProfiles.userId, targetUserId)))
        .limit(1);
      if (existing) {
        throw new TRPCError({ code: "CONFLICT", message: "An employee profile already exists for this person." });
      }
      if (input.employeeCode) {
        const [dup] = await db
          .select({ id: employeeProfiles.id })
          .from(employeeProfiles)
          .where(and(eq(employeeProfiles.workspaceId, workspace.id), eq(employeeProfiles.employeeCode, input.employeeCode)))
          .limit(1);
        if (dup) throw new TRPCError({ code: "CONFLICT", message: "That employee code is already in use." });
      }
      const result = await db.insert(employeeProfiles).values({
        workspaceId: workspace.id,
        userId: targetUserId,
        employeeCode: input.employeeCode ?? null,
        phone: input.phone ?? null,
        photoUrl: input.photoUrl ?? null,
        departmentId: input.departmentId ?? null,
        jobTitle: input.jobTitle ?? null,
        reportingManagerUserId: input.reportingManagerUserId ?? null,
        dateJoined: input.dateJoined ?? null,
        employmentStatus: input.employmentStatus ?? "active",
      });
      const id = Number(result[0].insertId);
      await logActivity(db, workspace.id, userId, "employee.create", `Added employee profile #${id}`, { entityType: "employee", entityId: id });
      await audit(db, workspace.id, userId, "employee.create", "employee", id, { userId: targetUserId });
      return { id };
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: intId,
        employeeCode: z.string().trim().max(40).optional().nullable(),
        phone: z.string().trim().max(40).optional().nullable(),
        photoUrl: z.string().max(2_000_000).optional().nullable(),
        departmentId: z.number().int().positive().nullable().optional(),
        jobTitle: z.string().trim().max(120).optional().nullable(),
        reportingManagerUserId: z.number().int().positive().nullable().optional(),
        dateJoined: optionalDate,
        employmentStatus: z.enum(EMPLOYMENT_STATUSES).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await employeesActor(ctx);
      if (!canManageEmployees(role)) {
        throw manageDenied("edit");
      }
      const [profile] = await db
        .select()
        .from(employeeProfiles)
        .where(and(eq(employeeProfiles.id, input.id), eq(employeeProfiles.workspaceId, workspace.id)))
        .limit(1);
      if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "Employee not found." });
      const patch: Record<string, unknown> = {};
      if (input.employeeCode !== undefined) patch.employeeCode = input.employeeCode;
      if (input.phone !== undefined) patch.phone = input.phone;
      if (input.photoUrl !== undefined) patch.photoUrl = input.photoUrl;
      if (input.departmentId !== undefined) patch.departmentId = input.departmentId;
      if (input.jobTitle !== undefined) patch.jobTitle = input.jobTitle;
      if (input.reportingManagerUserId !== undefined) patch.reportingManagerUserId = input.reportingManagerUserId;
      if (input.dateJoined !== undefined) patch.dateJoined = input.dateJoined;
      if (input.employmentStatus !== undefined) patch.employmentStatus = input.employmentStatus;
      if (input.employeeCode) {
        const [dup] = await db
          .select({ id: employeeProfiles.id })
          .from(employeeProfiles)
          .where(and(eq(employeeProfiles.workspaceId, workspace.id), eq(employeeProfiles.employeeCode, input.employeeCode)))
          .limit(1);
        if (dup && dup.id !== profile.id) throw new TRPCError({ code: "CONFLICT", message: "That employee code is already in use." });
      }
      if (Object.keys(patch).length) {
        await db.update(employeeProfiles).set(patch).where(eq(employeeProfiles.id, profile.id));
      }
      await logActivity(db, workspace.id, userId, "employee.update", `Updated employee profile #${profile.id}`, { entityType: "employee", entityId: profile.id });
      await audit(db, workspace.id, userId, "employee.update", "employee", profile.id, patch);
      return { ok: true };
    }),

  deactivate: protectedProcedure
    .input(z.object({ id: intId }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await employeesActor(ctx);
      if (!canManageEmployees(role)) {
        throw manageDenied("deactivate");
      }
      const [profile] = await db
        .select()
        .from(employeeProfiles)
        .where(and(eq(employeeProfiles.id, input.id), eq(employeeProfiles.workspaceId, workspace.id)))
        .limit(1);
      if (!profile) throw new TRPCError({ code: "NOT_FOUND", message: "Employee not found." });
      await db.update(employeeProfiles).set({ employmentStatus: "inactive" }).where(eq(employeeProfiles.id, profile.id));
      await logActivity(db, workspace.id, userId, "employee.deactivate", `Deactivated employee profile #${profile.id}`, { entityType: "employee", entityId: profile.id });
      await audit(db, workspace.id, userId, "employee.deactivate", "employee", profile.id, {});
      return { ok: true };
    }),

  eligibleManagers: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace } = await employeesActor(ctx);
    const rows = await db
      .select({ member: workspaceMembers, user: users })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspace.id))
      .orderBy(asc(users.name));
    return rows.map(row => ({ userId: row.user.id, name: row.user.name ?? row.user.email ?? "Member", email: row.user.email, role: row.member.role }));
  }),

  constants: protectedProcedure.query(() => ({ employmentStatuses: EMPLOYMENT_STATUSES })),
});
