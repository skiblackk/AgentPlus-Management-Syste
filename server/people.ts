import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  LEAVE_STATUSES,
  LEAVE_TYPES,
  attendanceRecords,
  leaveRequests,
  users,
  workspaceMembers,
} from "../drizzle/schema";
import { getDb } from "./db";
import { protectedProcedure, router } from "./_core/trpc";
import { actor, audit, logActivity, notify } from "./business";
import { has } from "./access";
import type { TrpcContext } from "./_core/context";

/** Attendance and leave are the People module; an owner or admin can switch it off per member. */
async function peopleActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "people")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the People module." });
  }
  return membership;
}

const NAIROBI_TZ = "Africa/Nairobi";
const intId = z.number().int().positive();

export function nairobiDate(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: NAIROBI_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find(value => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function isManager(role: string): boolean {
  return role === "owner" || role === "admin" || role === "project_manager";
}

export function hoursBetween(start: Date, end: Date): number {
  return Math.round(((end.getTime() - start.getTime()) / 3_600_000) * 100) / 100;
}

/** Returns a user-facing reason when a leave window is unusable, or null when it is fine. */
export function leaveWindowError(startDate: string, endDate: string): string | null {
  if (!validDate(startDate) || !validDate(endDate)) return "Invalid date.";
  if (startDate > endDate) return "Start date must be on or before end date.";
  return null;
}

export const peopleRouter = router({
  attendance: router({
    today: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace, userId } = await peopleActor(ctx);
      const date = nairobiDate();
      const [record] = await db
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.workspaceId, workspace.id), eq(attendanceRecords.userId, userId), eq(attendanceRecords.businessDate, date)))
        .limit(1);
      return {
        date,
        timeZone: NAIROBI_TZ,
        record: record ?? null,
        hours: record?.checkOutAt ? hoursBetween(record.checkInAt, record.checkOutAt) : null,
      };
    }),

    checkIn: protectedProcedure
      .input(z.object({ note: z.string().trim().max(500).optional() }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId } = await peopleActor(ctx);
        const date = nairobiDate();
        const [existing] = await db
          .select()
          .from(attendanceRecords)
          .where(and(eq(attendanceRecords.workspaceId, workspace.id), eq(attendanceRecords.userId, userId), eq(attendanceRecords.businessDate, date)))
          .limit(1);
        if (existing) {
          throw new TRPCError({ code: "CONFLICT", message: "You have already checked in today." });
        }
        const result = await db.insert(attendanceRecords).values({
          workspaceId: workspace.id,
          userId,
          businessDate: date,
          note: input.note ?? null,
        });
        const id = Number(result[0].insertId);
        await logActivity(db, workspace.id, userId, "attendance.check_in", `Checked in on ${date}`, {
          entityType: "attendance",
          entityId: id,
        });
        await audit(db, workspace.id, userId, "attendance.check_in", "attendance", id, { date });
        return { id, date };
      }),

    checkOut: protectedProcedure.mutation(async ({ ctx }) => {
      const { db, workspace, userId } = await peopleActor(ctx);
      const date = nairobiDate();
      const [record] = await db
        .select()
        .from(attendanceRecords)
        .where(and(eq(attendanceRecords.workspaceId, workspace.id), eq(attendanceRecords.userId, userId), eq(attendanceRecords.businessDate, date)))
        .limit(1);
      if (!record) {
        throw new TRPCError({ code: "NOT_FOUND", message: "You have not checked in today." });
      }
      if (record.checkOutAt) {
        throw new TRPCError({ code: "CONFLICT", message: "You have already checked out today." });
      }
      const now = new Date();
      await db.update(attendanceRecords).set({ checkOutAt: now }).where(eq(attendanceRecords.id, record.id));
      const hours = hoursBetween(record.checkInAt, now);
      await logActivity(db, workspace.id, userId, "attendance.check_out", `Checked out on ${date} (${hours}h)`, {
        entityType: "attendance",
        entityId: record.id,
      });
      await audit(db, workspace.id, userId, "attendance.check_out", "attendance", record.id, { date, hours });
      return { id: record.id, date, hours };
    }),

    recent: protectedProcedure
      .input(z.object({ limit: z.number().int().min(1).max(90).default(14) }))
      .query(async ({ ctx, input }) => {
        const { db, workspace, userId } = await peopleActor(ctx);
        return db
          .select()
          .from(attendanceRecords)
          .where(and(eq(attendanceRecords.workspaceId, workspace.id), eq(attendanceRecords.userId, userId)))
          .orderBy(desc(attendanceRecords.businessDate))
          .limit(input.limit);
      }),

    team: protectedProcedure
      .input(z.object({ date: z.string().optional() }))
      .query(async ({ ctx, input }) => {
        const { db, workspace, role } = await peopleActor(ctx);
        if (!isManager(role)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only managers can view team attendance." });
        }
        const date = input.date && validDate(input.date) ? input.date : nairobiDate();
        const rows = await db
          .select({ record: attendanceRecords, member: workspaceMembers, user: users })
          .from(attendanceRecords)
          .innerJoin(
            workspaceMembers,
            and(eq(workspaceMembers.workspaceId, attendanceRecords.workspaceId), eq(workspaceMembers.userId, attendanceRecords.userId))
          )
          .innerJoin(users, eq(users.id, attendanceRecords.userId))
          .where(and(eq(attendanceRecords.workspaceId, workspace.id), eq(attendanceRecords.businessDate, date)))
          .orderBy(asc(users.name));
        return rows.map(row => ({
          ...row.record,
          name: row.user.name ?? row.user.email ?? "Member",
          email: row.user.email,
          title: row.member.title,
          role: row.member.role,
          hours: row.record.checkOutAt ? hoursBetween(row.record.checkInAt, row.record.checkOutAt) : null,
        }));
      }),
  }),
  leave: router({
    request: protectedProcedure
      .input(
        z.object({
          type: z.enum(LEAVE_TYPES),
          startDate: z.string(),
          endDate: z.string(),
          reason: z.string().trim().min(3).max(2000),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId } = await peopleActor(ctx);
        const windowError = leaveWindowError(input.startDate, input.endDate);
        if (windowError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: windowError });
        }
        const result = await db.insert(leaveRequests).values({
          workspaceId: workspace.id,
          userId,
          type: input.type,
          startDate: input.startDate,
          endDate: input.endDate,
          reason: input.reason,
        });
        const id = Number(result[0].insertId);
        await logActivity(db, workspace.id, userId, "leave.request", `Requested ${input.type} leave ${input.startDate} to ${input.endDate}`, {
          entityType: "leave",
          entityId: id,
        });
        await audit(db, workspace.id, userId, "leave.request", "leave", id, {
          type: input.type,
          startDate: input.startDate,
          endDate: input.endDate,
        });
        await notify(db, workspace.id, "leave", "Leave requested", "A new leave request is awaiting review.", "/people", { actorUserId: userId });
        return { id };
      }),

    mine: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace, userId } = await peopleActor(ctx);
      return db
        .select()
        .from(leaveRequests)
        .where(and(eq(leaveRequests.workspaceId, workspace.id), eq(leaveRequests.userId, userId)))
        .orderBy(desc(leaveRequests.createdAt));
    }),

    queue: protectedProcedure
      .input(z.object({ status: z.enum(LEAVE_STATUSES).optional() }))
      .query(async ({ ctx, input }) => {
        const { db, workspace, role } = await peopleActor(ctx);
        if (!isManager(role)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only managers can review leave requests." });
        }
        const conditions = [eq(leaveRequests.workspaceId, workspace.id)];
        if (input.status) conditions.push(eq(leaveRequests.status, input.status));
        const rows = await db
          .select({ request: leaveRequests, user: users, member: workspaceMembers })
          .from(leaveRequests)
          .innerJoin(users, eq(users.id, leaveRequests.userId))
          .leftJoin(
            workspaceMembers,
            and(eq(workspaceMembers.workspaceId, leaveRequests.workspaceId), eq(workspaceMembers.userId, leaveRequests.userId))
          )
          .where(and(...conditions))
          .orderBy(desc(leaveRequests.createdAt));
        return rows.map(row => ({
          ...row.request,
          name: row.user.name ?? row.user.email ?? "Member",
          email: row.user.email,
          title: row.member?.title ?? null,
          role: row.member?.role ?? "staff",
        }));
      }),

    decide: protectedProcedure
      .input(
        z.object({
          id: intId,
          status: z.enum(["approved", "declined"]),
          note: z.string().trim().max(1000).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId, role } = await peopleActor(ctx);
        if (!isManager(role)) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Only managers can decide leave requests." });
        }
        const [request] = await db
          .select()
          .from(leaveRequests)
          .where(and(eq(leaveRequests.id, input.id), eq(leaveRequests.workspaceId, workspace.id)))
          .limit(1);
        if (!request) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Leave request not found." });
        }
        if (request.status !== "pending") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only pending requests can be decided." });
        }
        await db
          .update(leaveRequests)
          .set({
            status: input.status,
            decisionBy: userId,
            decisionAt: new Date(),
            decisionNote: input.note ?? null,
          })
          .where(eq(leaveRequests.id, request.id));
        await logActivity(db, workspace.id, userId, "leave.decide", `${input.status === "approved" ? "Approved" : "Declined"} leave request #${request.id}`, {
          entityType: "leave",
          entityId: request.id,
        });
        await audit(db, workspace.id, userId, "leave.decide", "leave", request.id, {
          status: input.status,
          note: input.note ?? null,
        });
        await notify(db, workspace.id, "leave", `Leave ${input.status}`, `A leave request was ${input.status}.`, "/people", { actorUserId: userId });
        return { ok: true };
      }),

    cancel: protectedProcedure
      .input(z.object({ id: intId }))
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId } = await peopleActor(ctx);
        const [request] = await db
          .select()
          .from(leaveRequests)
          .where(and(eq(leaveRequests.id, input.id), eq(leaveRequests.workspaceId, workspace.id), eq(leaveRequests.userId, userId)))
          .limit(1);
        if (!request) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Leave request not found." });
        }
        if (request.status !== "pending") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Only pending requests can be cancelled." });
        }
        await db.update(leaveRequests).set({ status: "cancelled" }).where(eq(leaveRequests.id, request.id));
        await logActivity(db, workspace.id, userId, "leave.cancel", `Cancelled leave request #${request.id}`, {
          entityType: "leave",
          entityId: request.id,
        });
        await audit(db, workspace.id, userId, "leave.cancel", "leave", request.id, {});
        return { ok: true };
      }),
  }),

  constants: protectedProcedure.query(() => ({
    leaveTypes: LEAVE_TYPES,
    leaveStatuses: LEAVE_STATUSES,
    timeZone: NAIROBI_TZ,
  })),
});
