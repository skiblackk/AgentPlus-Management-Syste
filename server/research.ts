import { TRPCError } from "@trpc/server";
import type { Express, Request, Response } from "express";
import { and, desc, eq, inArray, like, or, sql } from "drizzle-orm";
import { z } from "zod";
import { researchAssets, researchEditRequests, researchMerges, researchPosts, users, workspaceMembers } from "../drizzle/schema";
import { protectedProcedure, router } from "./_core/trpc";
import { sdk } from "./_core/sdk";
import type { TrpcContext } from "./_core/context";
import { actor, audit, logActivity, notify } from "./business";
import { invokeLLM } from "./_core/llm";
import { diffStats, llmText, mergeSummaryMessages, unifiedDiff } from "./researchDiff";
import { effectiveAccess, has } from "./access";
import { getDb } from "./db";

/* ------------------------------------------------------------------ */
/* Limits and link parsing                                             */
/* ------------------------------------------------------------------ */

/** 20 MB upload, carried as base64 in the request body. */
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
/** ~2.5 MB after the browser shrinks the picture. */
export const MAX_IMAGE_BYTES = 2_500_000;
/** 20 MB for documents. */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
export const MAX_ASSETS_PER_POST = 12;

export const IMAGE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
export const VIDEO_MIMES = ["video/mp4", "video/webm", "video/quicktime", "video/ogg"] as const;
export const DOCUMENT_MIMES = ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/plain", "text/csv"] as const;

export type VideoProvider = "youtube" | "tiktok" | "vimeo" | "instagram" | "facebook" | "file" | "web";

export type ParsedVideoLink = {
  provider: VideoProvider;
  /** Address as the member pasted it (trimmed). */
  url: string;
  /** Player address when the provider can be embedded, otherwise null. */
  embedUrl: string | null;
  thumbnailUrl: string | null;
};

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

function youtube(id: string, url: string): ParsedVideoLink {
  return {
    provider: "youtube",
    url,
    embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
    thumbnailUrl: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
  };
}

/**
 * Recognises the video links staff actually paste: YouTube (watch, short and
 * shorts forms), TikTok, Vimeo, Instagram reels and Facebook video. Anything else
 * that is a valid http(s) address is kept as a plain web link.
 */
export function parseVideoLink(raw: string): ParsedVideoLink | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname;
  const parts = path.split("/").filter(Boolean);

  if (host === "youtu.be") {
    const id = parts[0] ?? "";
    if (YOUTUBE_ID.test(id)) return youtube(id, value);
  }

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
    const queryId = url.searchParams.get("v") ?? "";
    const pathId = ["embed", "shorts", "live", "v"].includes(parts[0] ?? "") ? parts[1] ?? "" : "";
    const id = YOUTUBE_ID.test(queryId) ? queryId : pathId;
    if (id && YOUTUBE_ID.test(id)) return youtube(id, value);
  }

  if (/(^|\.)tiktok\.com$/.test(host)) {
    const match = path.match(/\/(?:video|embed\/v2)\/(\d+)/);
    return {
      provider: "tiktok",
      url: value,
      embedUrl: match ? `https://www.tiktok.com/embed/v2/${match[1]}` : null,
      thumbnailUrl: null,
    };
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = [...parts].reverse().find(part => /^\d{6,}$/.test(part));
    if (id) {
      return { provider: "vimeo", url: value, embedUrl: `https://player.vimeo.com/video/${id}`, thumbnailUrl: null };
    }
  }

  if (host === "instagram.com") {
    const match = path.match(/\/(reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    if (match) {
      return {
        provider: "instagram",
        url: value,
        embedUrl: `https://www.instagram.com/${match[1]}/${match[2]}/embed`,
        thumbnailUrl: null,
      };
    }
  }

  if (host === "facebook.com" || host === "fb.watch" || host === "m.facebook.com") {
    return {
      provider: "facebook",
      url: value,
      embedUrl: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(value)}&show_text=false`,
      thumbnailUrl: null,
    };
  }

  if (/\.(mp4|webm|mov|m4v|ogg)$/i.test(path)) {
    return { provider: "file", url: value, embedUrl: value, thumbnailUrl: null };
  }

  return { provider: "web", url: value, embedUrl: null, thumbnailUrl: null };
}

/** Decoded byte length of a base64 payload, tolerating data-URL prefixes. */
export function base64Bytes(data: string): number {
  const payload = data.includes(",") ? data.slice(data.indexOf(",") + 1) : data;
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

function invalid(message: string): never {
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

function payload(data: string | undefined, mimeType: string | undefined, kind: "image" | "video" | "document") {
  if (!data) invalid(kind === "image" ? "Choose an image to attach." : kind === "video" ? "Choose a video to upload." : "Choose a document to upload.");
  const allowed: readonly string[] = kind === "image" ? IMAGE_MIMES : kind === "video" ? VIDEO_MIMES : DOCUMENT_MIMES;
  if (!mimeType || !allowed.includes(mimeType)) {
    invalid(kind === "image" ? "Images must be JPEG, PNG or WebP." : kind === "video" ? "Videos must be MP4, WebM, MOV or Ogg." : "Documents must be PDF, Word, Excel, CSV or text.");
  }
  const bytes = base64Bytes(data as string);
  const limit = kind === "image" ? MAX_IMAGE_BYTES : kind === "video" ? MAX_VIDEO_BYTES : MAX_DOCUMENT_BYTES;
  if (bytes === 0) invalid("That file is empty.");
  if (bytes > limit) {
    invalid(kind === "image" ? "That image is too large. Try a smaller file." : kind === "video" ? "Videos must be 20 MB or smaller. Paste a YouTube or TikTok link for longer video." : "Documents must be 20 MB or smaller.");
  }
  return { bytes, mimeType: mimeType as string, data: data as string };
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

const intId = z.number().int().positive();
const postTitle = z.string().trim().min(3).max(200);
const postBody = z.string().trim().min(1).max(60_000);
const postTopic = z.string().trim().max(60);

async function researchActor(ctx: TrpcContext) {
  const membership = await actor(ctx);
  if (!has(membership.access, "research")) {
    throw new TRPCError({ code: "FORBIDDEN", message: "You do not have access to the research library." });
  }
  return membership;
}

type Db = Awaited<ReturnType<typeof actor>>["db"];

/** Authors manage their own research; managers and admins can tidy the library. */
function canManage(role: string, authorUserId: number, userId: number) {
  return authorUserId === userId || role === "owner" || role === "admin" || role === "project_manager";
}

/**
 * Content belongs to the person who wrote it. Everyone else edits only after asking and being
 * approved; a manager's housekeeping rights (pin, delete) do not include the author's pen.
 */
function canEditContent(authorUserId: number, userId: number, approved: boolean) {
  return authorUserId === userId || approved;
}

/** Deleting is the author's call, or the workspace owner's; a manager cannot erase someone's work. */
function canDelete(authorUserId: number, userId: number, role: string) {
  return authorUserId === userId || role === "owner";
}

const PERMISSION_NEEDED = "This research belongs to its author. Ask them for edit permission first.";

/** The approved permission row for this person on this entry, if one exists. */
async function approvedEditRequest(db: Db, postId: number, requesterUserId: number) {
  const [row] = await db
    .select({ id: researchEditRequests.id })
    .from(researchEditRequests)
    .where(
      and(
        eq(researchEditRequests.postId, postId),
        eq(researchEditRequests.requesterUserId, requesterUserId),
        eq(researchEditRequests.status, "approved")
      )
    )
    .limit(1);
  return row ?? null;
}

export const researchRouter = router({
  /** Everything the library needs to render: entries, authors and attachment counts. */
  feed: protectedProcedure
    .input(z.object({ q: z.string().trim().max(120).optional(), topic: z.string().trim().max(60).optional() }).optional())
    .query(async ({ ctx, input }) => {
      const { db, workspace, role, userId } = await researchActor(ctx);
      const search = input?.q?.trim();
      const filters = [eq(researchPosts.workspaceId, workspace.id)];
      if (search) {
        const pattern = `%${search.replace(/[%_]/g, match => `\\${match}`)}%`;
        const match = or(like(researchPosts.title, pattern), like(researchPosts.body, pattern), like(researchPosts.topic, pattern));
        if (match) filters.push(match);
      }
      if (input?.topic) filters.push(eq(researchPosts.topic, input.topic));

      const rows = await db
        .select({
          id: researchPosts.id,
          title: researchPosts.title,
          topic: researchPosts.topic,
          body: researchPosts.body,
          pinned: researchPosts.pinned,
          authorUserId: researchPosts.authorUserId,
          createdAt: researchPosts.createdAt,
          updatedAt: researchPosts.updatedAt,
          authorName: users.name,
          authorEmail: users.email,
        })
        .from(researchPosts)
        .leftJoin(users, eq(users.id, researchPosts.authorUserId))
        .where(and(...filters))
        .orderBy(desc(researchPosts.pinned), desc(researchPosts.updatedAt))
        .limit(200);

      const assets = rows.length
        ? await db
            .select({ postId: researchAssets.postId, kind: researchAssets.kind })
            .from(researchAssets)
            .where(eq(researchAssets.workspaceId, workspace.id))
        : [];

      // One read for the whole page: who asked to edit what, and where they stand.
      const permissions = rows.length
        ? await db
            .select({
              postId: researchEditRequests.postId,
              requesterUserId: researchEditRequests.requesterUserId,
              status: researchEditRequests.status,
            })
            .from(researchEditRequests)
            .where(eq(researchEditRequests.workspaceId, workspace.id))
        : [];

      return {
        posts: rows.map(row => {
          const own = assets.filter(asset => asset.postId === row.id);
          return {
            id: row.id,
            title: row.title,
            topic: row.topic,
            excerpt: row.body.replace(/\s+/g, " ").slice(0, 260),
            pinned: row.pinned,
            authorUserId: row.authorUserId,
            authorName: row.authorName ?? row.authorEmail ?? "Team member",
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            images: own.filter(asset => asset.kind === "image").length,
            videos: own.filter(asset => asset.kind === "video").length,
            links: own.filter(asset => asset.kind === "link").length,
            isMine: row.authorUserId === userId,
            canEdit: canEditContent(row.authorUserId, userId, permissions.some(permission =>
              permission.postId === row.id && permission.requesterUserId === userId && permission.status === "approved"
            )),
            canManage: canManage(role, row.authorUserId, userId),
            canDelete: canDelete(row.authorUserId, userId, role),
            /** Only the author is shown how many colleagues are waiting on them. */
            pendingRequests: row.authorUserId === userId
              ? permissions.filter(permission => permission.postId === row.id && permission.status === "pending").length
              : 0,
            myRequestStatus:
              permissions.find(permission => permission.postId === row.id && permission.requesterUserId === userId)?.status ?? null,
            editors: permissions.filter(permission => permission.postId === row.id && permission.status === "approved").length,
          };
        }),
        topics: [...new Set(rows.map(row => row.topic).filter(Boolean))].sort(),
      };
    }),

  get: protectedProcedure.input(z.object({ id: intId })).query(async ({ ctx, input }) => {
    const { db, workspace, role, userId } = await researchActor(ctx);
    const [row] = await db
      .select({
        id: researchPosts.id,
        title: researchPosts.title,
        topic: researchPosts.topic,
        body: researchPosts.body,
        pinned: researchPosts.pinned,
        authorUserId: researchPosts.authorUserId,
        createdAt: researchPosts.createdAt,
        updatedAt: researchPosts.updatedAt,
        authorName: users.name,
        authorEmail: users.email,
      })
      .from(researchPosts)
      .leftJoin(users, eq(users.id, researchPosts.authorUserId))
      .where(and(eq(researchPosts.id, input.id), eq(researchPosts.workspaceId, workspace.id)))
      .limit(1);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Research entry not found" });

    const assets = await db
      .select({
        id: researchAssets.id,
        kind: researchAssets.kind,
        provider: researchAssets.provider,
        url: researchAssets.url,
        mimeType: researchAssets.mimeType,
        fileName: researchAssets.fileName,
        sizeBytes: researchAssets.sizeBytes,
      })
      .from(researchAssets)
      .where(and(eq(researchAssets.postId, row.id), eq(researchAssets.workspaceId, workspace.id)))
      .orderBy(researchAssets.id);

    const permissionRows = await db
      .select({
        id: researchEditRequests.id,
        status: researchEditRequests.status,
        message: researchEditRequests.message,
        decisionNote: researchEditRequests.decisionNote,
        requesterUserId: researchEditRequests.requesterUserId,
        ownerUserId: researchEditRequests.ownerUserId,
        createdAt: researchEditRequests.createdAt,
        decidedAt: researchEditRequests.decidedAt,
        requesterName: users.name,
        requesterEmail: users.email,
      })
      .from(researchEditRequests)
      .leftJoin(users, eq(users.id, researchEditRequests.requesterUserId))
      .where(and(eq(researchEditRequests.postId, row.id), eq(researchEditRequests.workspaceId, workspace.id)))
      .orderBy(desc(researchEditRequests.id));

    const mine = row.authorUserId === userId;
    const myPermission = permissionRows.find(permission => permission.requesterUserId === userId) ?? null;

    return {
      id: row.id,
      title: row.title,
      topic: row.topic,
      body: row.body,
      pinned: row.pinned,
      authorUserId: row.authorUserId,
      authorName: row.authorName ?? row.authorEmail ?? "Team member",
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      assets: assets.map(asset => {
        const meta = asset.kind === "link" && asset.url ? parseVideoLink(asset.url) : null;
        return { ...asset, embedUrl: meta?.embedUrl ?? null, thumbnailUrl: meta?.thumbnailUrl ?? null };
      }),
      isMine: mine,
      canEdit: canEditContent(row.authorUserId, userId, myPermission?.status === "approved"),
      canManage: canManage(role, row.authorUserId, userId),
      canDelete: canDelete(row.authorUserId, userId, role),
      // The author sees every ask; anyone else only sees their own conversation.
      permissions: (mine ? permissionRows : permissionRows.filter(permission => permission.requesterUserId === userId)).map(permission => ({
        ...permission,
        requesterName: permission.requesterName ?? permission.requesterEmail ?? "Team member",
      })),
    };
  }),

  create: protectedProcedure
    .input(
      z.object({
        title: postTitle,
        topic: postTopic.optional().default(""),
        body: postBody,
        images: z.array(z.object({ data: z.string().max(4_000_000), mimeType: z.string().max(120) })).max(6).optional(),
        documents: z.array(z.object({ data: z.string().max(28_000_000), mimeType: z.string().max(120), fileName: z.string().max(255).optional() })).max(6).optional(),
        links: z.array(z.string().trim().max(2048)).max(6).optional(),
        video: z
          .object({ data: z.string().max(28_000_000), mimeType: z.string().max(120), fileName: z.string().max(255).optional() })
          .nullish(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await researchActor(ctx);

      const images = (input.images ?? []).map(image => ({
        ...payload(image.data, image.mimeType, "image"),
        fileName: null as string | null,
      }));
      const links = (input.links ?? []).map(link => {
        const parsed = parseVideoLink(link);
        if (!parsed) invalid(`That link could not be read: ${link.slice(0, 80)}`);
        return parsed;
      });
      const video = input.video
        ? { ...payload(input.video.data, input.video.mimeType, "video"), fileName: input.video.fileName ?? null }
        : null;
      const documents = (input.documents ?? []).map(doc => ({
        ...payload(doc.data, doc.mimeType, "document"),
        fileName: doc.fileName ?? null,
      }));

      const [created] = await db
        .insert(researchPosts)
        .values({
          workspaceId: workspace.id,
          authorUserId: userId,
          title: input.title,
          topic: input.topic ?? "",
          body: input.body,
        })
        .$returningId();

      const assets = [
        ...images.map(image => ({
          workspaceId: workspace.id,
          postId: created.id,
          kind: "image" as const,
          provider: "",
          mimeType: image.mimeType,
          fileName: image.fileName,
          sizeBytes: image.bytes,
          data: image.data,
        })),
        ...(video
          ? [
              {
                workspaceId: workspace.id,
                postId: created.id,
                kind: "video" as const,
                provider: "upload",
                mimeType: video.mimeType,
                fileName: video.fileName,
                sizeBytes: video.bytes,
                data: video.data,
              },
            ]
          : []),
        ...documents.map(doc => ({
          workspaceId: workspace.id,
          postId: created.id,
          kind: "document" as const,
          provider: "upload",
          mimeType: doc.mimeType,
          fileName: doc.fileName,
          sizeBytes: doc.bytes,
          data: doc.data,
        })),
        ...links.map(link => ({
          workspaceId: workspace.id,
          postId: created.id,
          kind: "link" as const,
          provider: link.provider,
          url: link.url,
          mimeType: null,
          fileName: null,
          sizeBytes: null,
          data: null,
        })),
      ];
      if (assets.length) await db.insert(researchAssets).values(assets);

      await audit(db, workspace.id, userId, "research.create", "researchPost", created.id, {
        title: input.title,
        images: images.length,
        videos: video ? 1 : 0,
        documents: documents.length,
        links: links.length,
      });
      await logActivity(db, workspace.id, userId, "research", `${role === "staff" ? "Staff" : "Team"} filed research “${input.title.slice(0, 80)}”`, {
        entityType: "researchPost",
        entityId: created.id,
      });
      await notify(
        db,
        workspace.id,
        "research",
        "New research filed",
        `${ctx.user?.name ?? "A teammate"} added “${input.title.slice(0, 90)}” to the library.`,
        "/research",
        { actorUserId: userId }
      );

      return { id: created.id };
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: intId,
        title: postTitle.optional(),
        topic: postTopic.optional(),
        body: postBody.optional(),
        pinned: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await researchActor(ctx);
      const [post] = await db
        .select()
        .from(researchPosts)
        .where(and(eq(researchPosts.id, input.id), eq(researchPosts.workspaceId, workspace.id)))
        .limit(1);
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Research entry not found" });
      const editsContent = input.title !== undefined || input.topic !== undefined || input.body !== undefined;
      if (editsContent) {
        const grant = await approvedEditRequest(db, post.id, userId);
        if (!canEditContent(post.authorUserId, userId, Boolean(grant))) {
          throw new TRPCError({ code: "FORBIDDEN", message: PERMISSION_NEEDED });
        }
      }
      if (input.pinned !== undefined && !canManage(role, post.authorUserId, userId)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the author or a manager can pin research." });
      }
      const patch: Record<string, unknown> = {};
      if (input.title !== undefined) patch.title = input.title;
      if (input.topic !== undefined) patch.topic = input.topic;
      if (input.body !== undefined) patch.body = input.body;
      if (input.pinned !== undefined) patch.pinned = input.pinned;
      if (Object.keys(patch).length === 0) return { ok: true };
      await db.update(researchPosts).set(patch).where(eq(researchPosts.id, post.id));
      await audit(db, workspace.id, userId, "research.update", "researchPost", post.id, { fields: Object.keys(patch) });
      return { ok: true };
    }),

  remove: protectedProcedure.input(z.object({ id: intId })).mutation(async ({ ctx, input }) => {
    const { db, workspace, userId, role } = await researchActor(ctx);
    const [post] = await db
      .select()
      .from(researchPosts)
      .where(and(eq(researchPosts.id, input.id), eq(researchPosts.workspaceId, workspace.id)))
      .limit(1);
    if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Research entry not found" });
    if (!canDelete(post.authorUserId, userId, role)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Only the author or the workspace owner can delete this entry." });
    }
    await db.delete(researchAssets).where(and(eq(researchAssets.postId, post.id), eq(researchAssets.workspaceId, workspace.id)));
    await db.delete(researchPosts).where(eq(researchPosts.id, post.id));
    await audit(db, workspace.id, userId, "research.remove", "researchPost", post.id, { title: post.title });
    return { ok: true };
  }),

  /** Adds one attachment to an existing entry: an image, an uploaded video or a video link. */
  attach: protectedProcedure
    .input(
      z.object({
        postId: intId,
        kind: z.enum(["image", "video", "link", "document"]),
        data: z.string().max(28_000_000).optional(),
        mimeType: z.string().max(120).optional(),
        fileName: z.string().max(255).optional(),
        url: z.string().trim().max(2048).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await researchActor(ctx);
      const [post] = await db
        .select()
        .from(researchPosts)
        .where(and(eq(researchPosts.id, input.postId), eq(researchPosts.workspaceId, workspace.id)))
        .limit(1);
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Research entry not found" });
      const grant = await approvedEditRequest(db, post.id, userId);
      if (!canEditContent(post.authorUserId, userId, Boolean(grant))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Media belongs to the author. Ask them for edit permission first." });
      }
      const [count] = await db
        .select({ total: sql<number>`count(*)` })
        .from(researchAssets)
        .where(and(eq(researchAssets.postId, post.id), eq(researchAssets.workspaceId, workspace.id)));
      if (Number(count?.total ?? 0) >= MAX_ASSETS_PER_POST) {
        invalid(`Each entry can hold up to ${MAX_ASSETS_PER_POST} attachments.`);
      }

      if (input.kind === "link") {
        const parsed = input.url ? parseVideoLink(input.url) : null;
        if (!parsed) invalid("Paste a YouTube, TikTok or other http(s) link.");
        const [created] = await db
          .insert(researchAssets)
          .values({
            workspaceId: workspace.id,
            postId: post.id,
            kind: "link",
            provider: parsed.provider,
            url: parsed.url,
          })
          .$returningId();
        await audit(db, workspace.id, userId, "research.attach", "researchPost", post.id, { kind: "link", provider: parsed.provider });
        return { id: created.id };
      }

      const file = payload(input.data, input.mimeType, input.kind as "image" | "video" | "document");
      const [created] = await db
        .insert(researchAssets)
        .values({
          workspaceId: workspace.id,
          postId: post.id,
          kind: input.kind,
          provider: input.kind === "video" || input.kind === "document" ? "upload" : "",
          mimeType: file.mimeType,
          fileName: input.fileName ?? null,
          sizeBytes: file.bytes,
          data: file.data,
        })
        .$returningId();
      await audit(db, workspace.id, userId, "research.attach", "researchPost", post.id, { kind: input.kind, bytes: file.bytes });
      return { id: created.id };
    }),

  removeAsset: protectedProcedure.input(z.object({ id: intId })).mutation(async ({ ctx, input }) => {
          const { db, workspace, userId } = await researchActor(ctx);
      const [asset] = await db
      .select({ id: researchAssets.id, postId: researchAssets.postId, authorUserId: researchPosts.authorUserId })
      .from(researchAssets)
      .leftJoin(researchPosts, eq(researchPosts.id, researchAssets.postId))
      .where(and(eq(researchAssets.id, input.id), eq(researchAssets.workspaceId, workspace.id)))
      .limit(1);
    if (!asset) throw new TRPCError({ code: "NOT_FOUND", message: "Attachment not found" });
    const grant = await approvedEditRequest(db, asset.postId, userId);
    if (!canEditContent(asset.authorUserId ?? 0, userId, Boolean(grant))) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Attachments belong to the author. Ask them for edit permission first." });
    }
    await db.delete(researchAssets).where(eq(researchAssets.id, asset.id));
    await audit(db, workspace.id, userId, "research.removeAsset", "researchPost", asset.postId, { assetId: asset.id });
    return { ok: true };
  }),

  /* ------------------------------------------------------------------ */
  /* Edit permission: the author's research stays theirs                  */
  /* ------------------------------------------------------------------ */

  /** A colleague asks the author for the pen. Nothing changes until the author answers. */
  requestEdit: protectedProcedure
    .input(z.object({ postId: intId, message: z.string().trim().max(500).optional() }))
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await researchActor(ctx);
      const [post] = await db
        .select({ id: researchPosts.id, title: researchPosts.title, authorUserId: researchPosts.authorUserId })
        .from(researchPosts)
        .where(and(eq(researchPosts.id, input.postId), eq(researchPosts.workspaceId, workspace.id)))
        .limit(1);
      if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Research entry not found" });
      if (post.authorUserId === userId) invalid("This research is already yours to edit.");
      if (await approvedEditRequest(db, post.id, userId)) {
        invalid("You already have permission to edit this entry.");
      }

      const message = input.message?.trim() ?? "";
      const [existing] = await db
        .select({ id: researchEditRequests.id, status: researchEditRequests.status })
        .from(researchEditRequests)
        .where(and(eq(researchEditRequests.postId, post.id), eq(researchEditRequests.requesterUserId, userId)))
        .limit(1);

      if (existing?.status === "pending") invalid("Your request is already waiting for the author.");
      if (existing) {
        await db
          .update(researchEditRequests)
          .set({ status: "pending", message, decisionNote: null, decidedAt: null })
          .where(eq(researchEditRequests.id, existing.id));
      } else {
        await db.insert(researchEditRequests).values({
          workspaceId: workspace.id,
          postId: post.id,
          requesterUserId: userId,
          ownerUserId: post.authorUserId,
          message,
        });
      }

      await audit(db, workspace.id, userId, "research.requestEdit", "researchPost", post.id, { ownerUserId: post.authorUserId });
      await notify(
        db,
        workspace.id,
        "research",
        "Edit permission requested",
        `${ctx.user?.name ?? "A teammate"} asked to edit “${post.title.slice(0, 80)}”.`,
        "/research",
        { actorUserId: userId }
      );
      return { ok: true };
    }),

  /** The asks this person has to answer, and the ones they are waiting on. */
  editRequests: protectedProcedure.query(async ({ ctx }) => {
    const { db, workspace, userId } = await researchActor(ctx);
    const rows = await db
      .select({
        id: researchEditRequests.id,
        postId: researchEditRequests.postId,
        postTitle: researchPosts.title,
        ownerUserId: researchEditRequests.ownerUserId,
        requesterUserId: researchEditRequests.requesterUserId,
        message: researchEditRequests.message,
        status: researchEditRequests.status,
        decisionNote: researchEditRequests.decisionNote,
        createdAt: researchEditRequests.createdAt,
        decidedAt: researchEditRequests.decidedAt,
        requesterName: users.name,
        requesterEmail: users.email,
      })
      .from(researchEditRequests)
      .innerJoin(researchPosts, eq(researchPosts.id, researchEditRequests.postId))
      .leftJoin(users, eq(users.id, researchEditRequests.requesterUserId))
      .where(eq(researchEditRequests.workspaceId, workspace.id))
      .orderBy(desc(researchEditRequests.id))
      .limit(250);

    const named = rows.map(row => ({
      ...row,
      requesterName: row.requesterName ?? row.requesterEmail ?? "Team member",
    }));
    return {
      incoming: named.filter(row => row.ownerUserId === userId && row.status === "pending"),
      outgoing: named.filter(row => row.requesterUserId === userId).slice(0, 20),
    };
  }),

  /** Only the author answers for their own research. */
  decideEditRequest: protectedProcedure
    .input(
      z.object({
        id: intId,
        status: z.enum(["approved", "declined", "revoked"]),
        note: z.string().trim().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await researchActor(ctx);
      const [row] = await db
        .select({
          id: researchEditRequests.id,
          postId: researchEditRequests.postId,
          requesterUserId: researchEditRequests.requesterUserId,
          ownerUserId: researchEditRequests.ownerUserId,
          postTitle: researchPosts.title,
          requesterName: users.name,
          requesterEmail: users.email,
        })
        .from(researchEditRequests)
        .innerJoin(researchPosts, eq(researchPosts.id, researchEditRequests.postId))
        .leftJoin(users, eq(users.id, researchEditRequests.requesterUserId))
        .where(and(eq(researchEditRequests.id, input.id), eq(researchEditRequests.workspaceId, workspace.id)))
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Request not found" });
      if (row.ownerUserId !== userId) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the author of this research can answer that request." });
      }

      await db
        .update(researchEditRequests)
        .set({ status: input.status, decisionNote: input.note ?? null, decidedAt: new Date() })
        .where(eq(researchEditRequests.id, row.id));
      await audit(db, workspace.id, userId, `research.${input.status}`, "researchPost", row.postId, {
        requesterUserId: row.requesterUserId,
      });

      const requester = row.requesterName ?? row.requesterEmail ?? "A teammate";
      const verb = input.status === "approved" ? "approved" : input.status === "declined" ? "declined" : "withdrawn";
      await notify(
        db,
        workspace.id,
        "research",
        `Edit permission ${verb}`,
        `${requester} · “${row.postTitle.slice(0, 80)}”.`,
        "/research",
        { actorUserId: userId }
      );
      return { ok: true };
    }),

  /* ------------------------------------------------------------------ */
  /* Merged copies: a diff file, never a rewrite of the originals         */
  /* ------------------------------------------------------------------ */

  merge: router({
    list: protectedProcedure.query(async ({ ctx }) => {
      const { db, workspace } = await researchActor(ctx);
      const rows = await db
        .select({
          id: researchMerges.id,
          title: researchMerges.title,
          topic: researchMerges.topic,
          sources: researchMerges.sources,
          createdAt: researchMerges.createdAt,
          summarisedAt: researchMerges.summarisedAt,
          summaryModel: researchMerges.summaryModel,
          createdByName: users.name,
          createdByEmail: users.email,
        })
        .from(researchMerges)
        .leftJoin(users, eq(users.id, researchMerges.createdByUserId))
        .where(eq(researchMerges.workspaceId, workspace.id))
        .orderBy(desc(researchMerges.id))
        .limit(50);
      return rows.map(row => ({
        ...row,
        createdByName: row.createdByName ?? row.createdByEmail ?? "Team member",
        hasSummary: Boolean(row.summarisedAt),
      }));
    }),

    get: protectedProcedure.input(z.object({ id: intId })).query(async ({ ctx, input }) => {
      const { db, workspace } = await researchActor(ctx);
      const [row] = await db
        .select({
          id: researchMerges.id,
          title: researchMerges.title,
          topic: researchMerges.topic,
          sourceIds: researchMerges.sourceIds,
          sources: researchMerges.sources,
          diff: researchMerges.diff,
          summary: researchMerges.summary,
          summaryModel: researchMerges.summaryModel,
          summarisedAt: researchMerges.summarisedAt,
          createdAt: researchMerges.createdAt,
          createdByName: users.name,
          createdByEmail: users.email,
        })
        .from(researchMerges)
        .leftJoin(users, eq(users.id, researchMerges.createdByUserId))
        .where(and(eq(researchMerges.id, input.id), eq(researchMerges.workspaceId, workspace.id)))
        .limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Merged copy not found" });
      return {
        ...row,
        createdByName: row.createdByName ?? row.createdByEmail ?? "Team member",
        stats: diffStats(row.diff),
      };
    }),

    /** Builds the diff file. Both entries are read and left exactly as they were. */
    create: protectedProcedure
      .input(
        z.object({
          leftId: intId,
          rightId: intId,
          title: z.string().trim().max(200).optional(),
          topic: z.string().trim().max(60).optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        const { db, workspace, userId } = await researchActor(ctx);
        if (input.leftId === input.rightId) invalid("Pick two different research entries to merge.");

        const rows = await db
          .select({
            id: researchPosts.id,
            title: researchPosts.title,
            topic: researchPosts.topic,
            body: researchPosts.body,
            authorName: users.name,
            authorEmail: users.email,
          })
          .from(researchPosts)
          .leftJoin(users, eq(users.id, researchPosts.authorUserId))
          .where(
            and(
              eq(researchPosts.workspaceId, workspace.id),
              or(eq(researchPosts.id, input.leftId), eq(researchPosts.id, input.rightId))
            )
          );
        const left = rows.find(row => row.id === input.leftId);
        const right = rows.find(row => row.id === input.rightId);
        if (!left || !right) invalid("Both research entries must be in this workspace.");

        const sources = [left, right].map(row => ({
          id: row.id,
          title: row.title,
          author: row.authorName ?? row.authorEmail ?? "Team member",
          body: row.body,
        }));
        const diff = unifiedDiff(sources[0], sources[1]);
        const title = (input.title?.trim() || `${left.title} × ${right.title}`).slice(0, 240);
        const topic = input.topic?.trim() || left.topic || right.topic || "";

        const [created] = await db
          .insert(researchMerges)
          .values({
            workspaceId: workspace.id,
            createdByUserId: userId,
            title,
            topic,
            sourceIds: [left.id, right.id],
            sources: sources.map(source => ({ id: source.id, title: source.title, author: source.author })),
            diff,
          })
          .$returningId();

        await audit(db, workspace.id, userId, "research.merge", "researchMerge", created.id, {
          sources: [left.id, right.id],
        });
        return { id: created.id, stats: diffStats(diff) };
      }),

    /** The AI reads both entries and writes the single best version of the two. */
    summarise: protectedProcedure.input(z.object({ id: intId })).mutation(async ({ ctx, input }) => {
      const { db, workspace, userId } = await researchActor(ctx);
      const [merge] = await db
        .select()
        .from(researchMerges)
        .where(and(eq(researchMerges.id, input.id), eq(researchMerges.workspaceId, workspace.id)))
        .limit(1);
      if (!merge) throw new TRPCError({ code: "NOT_FOUND", message: "Merged copy not found" });

      const sourceIds = merge.sourceIds ?? [];
      const rows = sourceIds.length
        ? await db
            .select({
              id: researchPosts.id,
              title: researchPosts.title,
              body: researchPosts.body,
              authorName: users.name,
              authorEmail: users.email,
            })
            .from(researchPosts)
            .leftJoin(users, eq(users.id, researchPosts.authorUserId))
            .where(and(eq(researchPosts.workspaceId, workspace.id), inArray(researchPosts.id, sourceIds)))
        : [];
      const sources = sourceIds
        .map(id => rows.find(row => row.id === id))
        .filter((row): row is (typeof rows)[number] => Boolean(row))
        .map(row => ({
          id: row.id,
          title: row.title,
          author: row.authorName ?? row.authorEmail ?? "Team member",
          body: row.body,
        }));
      if (sources.length < 2) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "One of the merged entries was deleted, so there is nothing left to summarise.",
        });
      }

      let result;
      try {
        result = await invokeLLM({
          messages: mergeSummaryMessages(sources[0], sources[1], merge.topic),
          maxTokens: 1200,
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : "The editor model is unavailable.";
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: /not configured/i.test(detail)
            ? "The AI editor is not configured for this workspace yet. The diff file is saved and downloadable."
            : `The AI editor could not finish: ${detail.slice(0, 160)}`,
        });
      }

      const summary = llmText(result.choices[0]?.message?.content ?? "");
      if (!summary) {
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The AI editor returned nothing. Try again." });
      }

      await db
        .update(researchMerges)
        .set({ summary, summaryModel: result.model ?? null, summarisedAt: new Date() })
        .where(eq(researchMerges.id, merge.id));
      await audit(db, workspace.id, userId, "research.merge.summarise", "researchMerge", merge.id, {
        model: result.model ?? null,
      });
      return { summary, model: result.model ?? null };
    }),

    remove: protectedProcedure.input(z.object({ id: intId })).mutation(async ({ ctx, input }) => {
      const { db, workspace, userId, role } = await researchActor(ctx);
      const [merge] = await db
        .select({ id: researchMerges.id, createdByUserId: researchMerges.createdByUserId })
        .from(researchMerges)
        .where(and(eq(researchMerges.id, input.id), eq(researchMerges.workspaceId, workspace.id)))
        .limit(1);
      if (!merge) throw new TRPCError({ code: "NOT_FOUND", message: "Merged copy not found" });
      if (merge.createdByUserId !== userId && !["owner", "admin"].includes(role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Only the person who made this merge or an owner can remove it." });
      }
      await db.delete(researchMerges).where(eq(researchMerges.id, merge.id));
      await audit(db, workspace.id, userId, "research.merge.remove", "researchMerge", merge.id, {});
      return { ok: true };
    }),
  }),
});

/* ------------------------------------------------------------------ */
/* Authenticated media route                                           */
/* ------------------------------------------------------------------ */

/**
 * Serves image and video bytes for the library. Assets are workspace-scoped and
 * require the research module, so the URL is not a public sharing link. Range
 * requests are honoured so the browser can seek inside a video.
 */
export function registerResearchRoutes(app: Express) {
  app.get("/api/research/assets/:id", async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid asset" });

    let user;
    try {
      user = await sdk.authenticateRequest(req);
    } catch {
      return res.status(401).json({ error: "Please sign in" });
    }
    if (!user) return res.status(401).json({ error: "Please sign in" });

    // Read the membership directly: a video asks for many byte ranges, and this path must
    // not run the workspace/catalogue housekeeping that `actor` performs on every request.
    const db = await getDb();
    if (!db) return res.status(503).json({ error: "Database is not available" });
    const [member] = await db
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, user.id))
      .limit(1);
    if (!member) return res.status(403).json({ error: "Workspace access denied" });
    if (!has(effectiveAccess(member.role, member.access), "research")) {
      return res.status(403).json({ error: "No access to the research library" });
    }

    const [asset] = await db
      .select()
      .from(researchAssets)
      .where(and(eq(researchAssets.id, id), eq(researchAssets.workspaceId, member.workspaceId)))
      .limit(1);
    if (!asset) return res.status(404).json({ error: "Not found" });

    if (!asset.data) {
      if (asset.url) return res.redirect(302, asset.url);
      return res.status(404).json({ error: "No file stored for this attachment" });
    }

    const buffer = Buffer.from(asset.data, "base64");
    const total = buffer.length;
    const safeName = (asset.fileName ?? `attachment-${asset.id}`).replace(/[^\w.-]/g, "_");

    res.setHeader("Content-Type", asset.mimeType ?? "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        const start = match[1] ? Number(match[1]) : 0;
        const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        if (Number.isNaN(start) || start > end || start >= total) {
          res.status(416).setHeader("Content-Range", `bytes */${total}`);
          return res.end();
        }
        const slice = buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", String(slice.length));
        return res.end(slice);
      }
    }

    res.setHeader("Content-Length", String(total));
    return res.end(buffer);
  });
}
