import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import {
  businessNotifications,
  teamMessageReads,
  teamMessages,
  users,
  workspaceMembers,
} from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import type { TrpcContext } from "./_core/context";
import { actor, audit, notify, visibleTo } from "./business";
import { effectiveAccess, has } from "./access";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Same module switch as the rest of the workspace, so access is real on the server too. */
async function messagesActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "messages")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to team messages." });
  }
  return membership;
}

type MemberRow = {
  userId: number;
  role: string;
  title: string | null;
  access: Record<string, unknown> | string | null;
  name: string | null;
  email: string | null;
};

async function readMembers(db: Awaited<ReturnType<typeof actor>>["db"], workspaceId: number): Promise<MemberRow[]> {
  return db
    .select({
      userId: workspaceMembers.userId,
      role: workspaceMembers.role,
      title: workspaceMembers.title,
      access: workspaceMembers.access,
      name: users.name,
      email: users.email,
    })
    .from(workspaceMembers)
    .leftJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(workspaceMembers.id));
}

/** A member only appears in the directory while they hold the messages module. */
function takesMessages(member: { role: string; access: Record<string, unknown> | string | null }): boolean {
  return has(effectiveAccess(member.role, member.access), "messages");
}

/**
 * Direct messages are private to their two people; broadcasts are readable by the whole
 * workspace. This is the filter every read path shares.
 */
export function canSeeMessage(
  message: { kind: string; senderUserId: number; recipientUserId: number | null },
  userId: number
): boolean {
  if (message.kind === "broadcast") return true;
  return message.senderUserId === userId || message.recipientUserId === userId;
}

const intId = z.number().int().positive();
const body = z.string().trim().min(1).max(4000);

const messageColumns = {
  id: teamMessages.id,
  senderUserId: teamMessages.senderUserId,
  recipientUserId: teamMessages.recipientUserId,
  kind: teamMessages.kind,
  body: teamMessages.body,
  createdAt: teamMessages.createdAt,
  senderName: users.name,
  senderEmail: users.email,
};

type MessageRow = {
  id: number;
  senderUserId: number;
  recipientUserId: number | null;
  kind: string;
  body: string;
  createdAt: Date;
  senderName: string | null;
  senderEmail: string | null;
};

const outbound = (row: MessageRow, userId: number) => ({
  id: row.id,
  body: row.body,
  kind: row.kind,
  createdAt: row.createdAt,
  senderUserId: row.senderUserId,
  senderName: row.senderName ?? row.senderEmail ?? "Team member",
  mine: row.senderUserId === userId,
});

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export const messagesRouter = router({
  /** Conversations, unread counts and whether this member may broadcast. */
  overview: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, userId, role } = await messagesActor(ctx);
    const [members, recent, reads] = await Promise.all([
      readMembers(db, workspace.id),
      db
        .select()
        .from(teamMessages)
        .where(eq(teamMessages.workspaceId, workspace.id))
        .orderBy(desc(teamMessages.id))
        .limit(800),
      db
        .select({ messageId: teamMessageReads.messageId })
        .from(teamMessageReads)
        .where(and(eq(teamMessageReads.workspaceId, workspace.id), eq(teamMessageReads.userId, userId))),
    ]);

    const readIds = new Set(reads.map(row => row.messageId));
    const visible = recent.filter(row => canSeeMessage(row, userId));
    const direct = visible.filter(row => row.kind === "direct");
    const broadcasts = visible.filter(row => row.kind === "broadcast");
    const broadcastUnread = broadcasts.filter(
      row => row.senderUserId !== userId && !readIds.has(row.id)
    ).length;
    const lastBroadcast = broadcasts[0];
    const nameOf = (id: number) => {
      const member = members.find(row => row.userId === id);
      return member?.name ?? member?.email ?? "Team member";
    };

    const contacts = members
      .filter(member => member.userId !== userId && takesMessages(member))
      .map(member => {
        const conversation = direct.filter(
          row => row.senderUserId === member.userId || row.recipientUserId === member.userId
        );
        const last = conversation[0];
        const unread = conversation.filter(
          row => row.recipientUserId === userId && row.senderUserId === member.userId && !readIds.has(row.id)
        ).length;
        return {
          userId: member.userId,
          name: member.name ?? member.email ?? "Team member",
          email: member.email,
          role: member.role,
          title: member.title,
          lastMessage: last ? last.body.replace(/\s+/g, " ").slice(0, 120) : null,
          lastAt: last?.createdAt ?? null,
          unread,
        };
      })
      .sort((a, b) => {
        const left = a.lastAt ? new Date(a.lastAt).getTime() : 0;
        const right = b.lastAt ? new Date(b.lastAt).getTime() : 0;
        return right - left || a.name.localeCompare(b.name);
      });

    return {
      me: userId,
      canBroadcast: role === "owner" || role === "admin",
      broadcast: {
        lastMessage: lastBroadcast ? lastBroadcast.body.replace(/\s+/g, " ").slice(0, 120) : null,
        lastAt: lastBroadcast?.createdAt ?? null,
        lastSender: lastBroadcast ? nameOf(lastBroadcast.senderUserId) : null,
        unread: broadcastUnread,
      },
      contacts,
    };
  }),

  /** One conversation: the team broadcast when `memberId` is omitted, otherwise a direct thread. */
  thread: protectedProcedure
    .input(z.object({ memberId: intId.optional().nullable() }).optional())
    .query(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await messagesActor(ctx);
      const memberId = input?.memberId ?? null;

      if (!memberId) {
        const rows = await db
          .select(messageColumns)
          .from(teamMessages)
          .leftJoin(users, eq(users.id, teamMessages.senderUserId))
          .where(and(eq(teamMessages.workspaceId, workspace.id), eq(teamMessages.kind, "broadcast")))
          .orderBy(desc(teamMessages.id))
          .limit(200);
        return {
          kind: "broadcast" as const,
          title: "Team broadcast",
          subtitle: "Everyone in the workspace can read this channel.",
          canPost: role === "owner" || role === "admin",
          messages: rows.reverse().map(row => outbound(row, userId)),
        };
      }

      const members = await readMembers(db, workspace.id);
      const target = members.find(row => row.userId === memberId);
      if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
      if (!takesMessages(target)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "That member does not have access to team messages." });
      }

      const between = or(
        and(eq(teamMessages.senderUserId, userId), eq(teamMessages.recipientUserId, memberId)),
        and(eq(teamMessages.senderUserId, memberId), eq(teamMessages.recipientUserId, userId))
      );

      const rows = await db
        .select(messageColumns)
        .from(teamMessages)
        .leftJoin(users, eq(users.id, teamMessages.senderUserId))
        .where(and(eq(teamMessages.workspaceId, workspace.id), eq(teamMessages.kind, "direct"), between))
        .orderBy(desc(teamMessages.id))
        .limit(200);

      return {
        kind: "direct" as const,
        title: target.name ?? target.email ?? "Team member",
        subtitle: "Private conversation — only the two of you can read it.",
        canPost: true,
        messages: rows.reverse().map(row => outbound(row, userId)),
      };
    }),

  /** Sends a direct message, or a broadcast when no recipient is given. */
  send: protectedProcedure
    .input(z.object({ body, recipientUserId: intId.optional().nullable() }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await messagesActor(ctx);
      const broadcast = !input.recipientUserId;

      if (broadcast && role !== "owner" && role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only owners and admins can send a team broadcast." });
      }
      if (!broadcast && input.recipientUserId === userId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot message yourself." });
      }
      if (!broadcast) {
        const members = await readMembers(db, workspace.id);
        const target = members.find(row => row.userId === input.recipientUserId);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Team member not found" });
        if (!takesMessages(target)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "That member does not have access to team messages. Ask an owner or admin to grant it.",
          });
        }
      }

      const [inserted] = await db.insert(teamMessages).values({
        workspaceId: workspace.id,
        senderUserId: userId,
        recipientUserId: broadcast ? null : input.recipientUserId ?? null,
        kind: broadcast ? "broadcast" : "direct",
        body: input.body,
      });

      /* The inbox and the laptop alerts are both fed by notifications, so a message that raised
         none reached nobody until they happened to open Messages. A direct message is addressed to
         one member; a broadcast to the whole workspace (the sender is skipped by the alert hook). */
      const [sender] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
      const senderName = sender?.name?.trim() || "a teammate";
      const preview = input.body.replace(/\s+/g, " ").trim().slice(0, 140);

      if (broadcast) {
        await audit(db, workspace.id, userId, "messages.broadcast", "message", inserted.insertId, {
          chars: input.body.length,
        });
        await notify(db, workspace.id, "message", `Team broadcast from ${senderName}`, preview, "/messages", {
          actorUserId: userId,
        });
      } else {
        await notify(db, workspace.id, "message", `Message from ${senderName}`, preview, "/messages", {
          actorUserId: userId,
          recipientUserId: input.recipientUserId ?? null,
        });
      }

      return { id: inserted.insertId };
    }),

  /** Marks messages this member can actually see as read; anything else is ignored. */
  markRead: protectedProcedure
    .input(z.object({ ids: z.array(intId).max(100) }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await messagesActor(ctx);
      if (input.ids.length === 0) return { ok: true };

      const rows = await db
        .select({
          id: teamMessages.id,
          kind: teamMessages.kind,
          senderUserId: teamMessages.senderUserId,
          recipientUserId: teamMessages.recipientUserId,
        })
        .from(teamMessages)
        .where(and(eq(teamMessages.workspaceId, workspace.id), inArray(teamMessages.id, input.ids)));

      const readable = rows.filter(row => canSeeMessage(row, userId) && row.senderUserId !== userId);
      if (readable.length === 0) return { ok: true };

      await db
        .insert(teamMessageReads)
        .values(readable.map(row => ({ workspaceId: workspace.id, messageId: row.id, userId })))
        .onDuplicateKeyUpdate({ set: { readAt: new Date() } });

      /* Reading a conversation also reads the bell rows that announced it, otherwise the badge
         keeps counting messages the person has already seen. Only the notifications this member
         may see are cleared, and only for the conversations just opened. */
      const scopes: SQL[] = [];
      if (readable.some(row => row.kind === "broadcast")) {
        scopes.push(isNull(businessNotifications.recipientUserId)!);
      }
      const senders = [...new Set(readable.filter(row => row.kind === "direct").map(row => row.senderUserId))];
      if (senders.length > 0) {
        scopes.push(
          and(
            eq(businessNotifications.recipientUserId, userId),
            inArray(businessNotifications.actorUserId, senders)
          )!
        );
      }
      if (scopes.length > 0) {
        await db
          .update(businessNotifications)
          .set({ readAt: new Date() })
          .where(
            and(
              eq(businessNotifications.workspaceId, workspace.id),
              eq(businessNotifications.kind, "message"),
              isNull(businessNotifications.readAt),
              visibleTo(userId),
              or(...scopes)
            )
          );
      }

      return { ok: true };
    }),
});
