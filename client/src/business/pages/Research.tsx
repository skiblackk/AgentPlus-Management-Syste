import { useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  Clock,
  Download,
  FileText,
  FileVideo,
  GitMerge,
  ImagePlus,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  PenLine,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Select, Textarea, cls } from "../ui";

const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1600;

type StagedImage = { data: string; mimeType: string; name: string };
type StagedVideo = { data: string; mimeType: string; fileName: string };

type Draft = {
  title: string;
  topic: string;
  body: string;
  images: StagedImage[];
  links: string[];
  video: StagedVideo | null;
};

const emptyDraft = (): Draft => ({ title: "", topic: "", body: "", images: [], links: [], video: null });

const PROVIDER_LABELS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  vimeo: "Vimeo",
  instagram: "Instagram",
  facebook: "Facebook",
  file: "Video file",
  web: "Web link",
  upload: "Uploaded video",
  "": "Link",
};

function when(value: string | Date): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function size(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stripDataUrl(value: string): string {
  return value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
}

/** Shrinks a picture in the browser so a research entry stays light on the database. */
async function shrinkImage(file: File): Promise<StagedImage> {
  if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) throw new Error("Choose a PNG, JPG or WebP image");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot resize images");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
  const data = stripDataUrl(dataUrl);
  if (data.length > 3_300_000) throw new Error("That image is still too large after resizing");
  return { data, mimeType: "image/jpeg", name: file.name };
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(stripDataUrl(String(reader.result ?? "")));
    reader.onerror = () => reject(new Error("That file could not be read"));
    reader.readAsDataURL(file);
  });
}

export default function Research() {
  const utils = trpc.useUtils();
  const feed = trpc.research.feed.useQuery({});
  const [query, setQuery] = useState("");
  const [topic, setTopic] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ title: string; topic: string; body: string } | null>(null);
  const [requestFor, setRequestFor] = useState<{ id: number; title: string } | null>(null);
  const [requestNote, setRequestNote] = useState("");
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeLeft, setMergeLeft] = useState<number | null>(null);
  const [mergeRight, setMergeRight] = useState<number | null>(null);
  const [mergeId, setMergeId] = useState<number | null>(null);

  const detail = trpc.research.get.useQuery({ id: openId ?? 0 }, { enabled: openId !== null });
  const requests = trpc.research.editRequests.useQuery(undefined, { retry: 1 });
  const merges = trpc.research.merge.list.useQuery(undefined, { retry: 1 });
  const mergeDetail = trpc.research.merge.get.useQuery({ id: mergeId ?? 0 }, { enabled: mergeId !== null });

  const refreshFeed = () => utils.research.feed.invalidate();

  const create = trpc.research.create.useMutation({
    onSuccess: async created => {
      toast.success("Research saved");
      setComposing(false);
      setDraft(emptyDraft());
      await refreshFeed();
      setOpenId(created.id);
    },
    onError: error => toast.error(error.message),
  });

  const update = trpc.research.update.useMutation({
    onSuccess: async () => {
      toast.success("Research updated");
      setEditing(null);
      await Promise.all([refreshFeed(), utils.research.get.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const remove = trpc.research.remove.useMutation({
    onSuccess: async () => {
      toast.success("Research deleted");
      setOpenId(null);
      await refreshFeed();
    },
    onError: error => toast.error(error.message),
  });

  const attach = trpc.research.attach.useMutation({
    onSuccess: async () => {
      toast.success("Attachment added");
      await Promise.all([refreshFeed(), utils.research.get.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const removeAsset = trpc.research.removeAsset.useMutation({
    onSuccess: async () => {
      toast.success("Attachment removed");
      await Promise.all([refreshFeed(), utils.research.get.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const requestEdit = trpc.research.requestEdit.useMutation({
    onSuccess: async () => {
      toast.success("Permission requested");
      setRequestFor(null);
      setRequestNote("");
      await Promise.all([
        refreshFeed(),
        utils.research.get.invalidate(),
        utils.research.editRequests.invalidate(),
      ]);
    },
    onError: error => toast.error(error.message),
  });

  const decideRequest = trpc.research.decideEditRequest.useMutation({
    onSuccess: async (_result, variables) => {
      toast.success(variables.status === "approved" ? "Permission granted" : variables.status === "declined" ? "Request declined" : "Permission withdrawn");
      await Promise.all([
        refreshFeed(),
        utils.research.get.invalidate(),
        utils.research.editRequests.invalidate(),
      ]);
    },
    onError: error => toast.error(error.message),
  });

  const summarise = trpc.research.merge.summarise.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.research.merge.get.invalidate(), utils.research.merge.list.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const createMerge = trpc.research.merge.create.useMutation({
    onSuccess: async created => {
      setMergeOpen(false);
      setMergeLeft(null);
      setMergeRight(null);
      setMergeId(created.id);
      await utils.research.merge.list.invalidate();
      summarise.mutate({ id: created.id });
    },
    onError: error => toast.error(error.message),
  });

  const posts = feed.data?.posts ?? [];
  const topics = feed.data?.topics ?? [];
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return posts.filter(post => {
      if (topic && post.topic !== topic) return false;
      if (!needle) return true;
      return `${post.title} ${post.topic} ${post.excerpt}`.toLowerCase().includes(needle);
    });
  }, [posts, query, topic]);

  const incoming = requests.data?.incoming ?? [];
  const outgoing = requests.data?.outgoing ?? [];
  const detailPost = detail.data;
  const myAsk = detailPost && !detailPost.isMine ? detailPost.permissions[0] ?? null : null;
  const asks = detailPost?.isMine ? detailPost.permissions.filter(permission => permission.status === "pending") : [];
  const approvedEditors = detailPost?.isMine ? detailPost.permissions.filter(permission => permission.status === "approved") : [];

  const downloadDiff = () => {
    if (!mergeDetail.data) return;
    const blob = new Blob([mergeDetail.data.diff], { type: "text/x-diff;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${mergeDetail.data.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "research"}-merge-${mergeDetail.data.id}.diff`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy("images");
    try {
      const staged: StagedImage[] = [];
      for (const file of Array.from(files).slice(0, 6)) staged.push(await shrinkImage(file));
      setDraft(current => ({ ...current, images: [...current.images, ...staged].slice(0, 6) }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That image could not be added");
    } finally {
      setBusy(null);
    }
  };

  const addVideoFile = async (file: File | undefined) => {
    if (!file) return;
    if (!/^video\//.test(file.type)) {
      toast.error("Choose an MP4, WebM or MOV video");
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      toast.error("Videos must be 20 MB or smaller — paste a YouTube or TikTok link for longer video");
      return;
    }
    setBusy("video");
    try {
      const data = await readBase64(file);
      setDraft(current => ({ ...current, video: { data, mimeType: file.type, fileName: file.name } }));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That video could not be added");
    } finally {
      setBusy(null);
    }
  };

  const addLink = (value: string) => {
    const link = value.trim();
    if (!link) return;
    if (!/^https?:\/\//i.test(link)) {
      toast.error("Paste a full link starting with http:// or https://");
      return;
    }
    if (draft.links.includes(link)) return;
    setDraft(current => ({ ...current, links: [...current.links, link].slice(0, 6) }));
  };

  const submit = () => {
    if (draft.title.trim().length < 3) return toast.error("Give the research a title");
    if (!draft.body.trim()) return toast.error("Write what you found");
    create.mutate({
      title: draft.title.trim(),
      topic: draft.topic.trim(),
      body: draft.body,
      images: draft.images.map(image => ({ data: image.data, mimeType: image.mimeType })),
      links: draft.links,
      video: draft.video ? { data: draft.video.data, mimeType: draft.video.mimeType, fileName: draft.video.fileName } : null,
    });
  };

  const attachImage = async (files: FileList | null) => {
    if (!openId || !files?.length) return;
    setBusy("attach-image");
    try {
      const image = await shrinkImage(files[0]);
      attach.mutate({ postId: openId, kind: "image", data: image.data, mimeType: image.mimeType, fileName: image.name });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That image could not be added");
    } finally {
      setBusy(null);
    }
  };

  const attachVideo = async (file: File | undefined) => {
    if (!openId || !file) return;
    if (file.size > MAX_VIDEO_BYTES) {
      toast.error("Videos must be 20 MB or smaller — paste a YouTube or TikTok link for longer video");
      return;
    }
    setBusy("attach-video");
    try {
      attach.mutate({ postId: openId, kind: "video", data: await readBase64(file), mimeType: file.type, fileName: file.name });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That video could not be added");
    } finally {
      setBusy(null);
    }
  };

  const attachDocument = async (file: File | undefined) => {
    if (!openId || !file) return;
    if (file.size > 20 * 1024 * 1024) {
      toast.error("Documents must be 20 MB or smaller");
      return;
    }
    setBusy("attach-document");
    try {
      attach.mutate({ postId: openId, kind: "document", data: await readBase64(file), mimeType: file.type || "application/octet-stream", fileName: file.name });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That document could not be added");
    } finally {
      setBusy(null);
    }
  };

  if (feed.isLoading) return <Loading label="Loading research" />;
  if (feed.error) {
    return (
      <Empty
        icon={<BookOpen size={18} />}
        title="Research library unavailable"
        description={feed.error.message}
        action={<Button onClick={() => void feed.refetch()}>Try again</Button>}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Team knowledge"
        title="Research library"
        description="Written research, pictures, video and video links the team can learn from — kept inside the workspace."
        actions={
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => { setDraft(emptyDraft()); setComposing(true); }}>
            New research
          </Button>
        }
      />

      <div className="bx-toolbar">
        <div className="bx-search" style={{ maxWidth: 320 }}>
          <Search size={14} />
          <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search research…" />
        </div>
        <Select value={topic} onChange={event => setTopic(event.target.value)} style={{ maxWidth: 210 }}>
          <option value="">All topics</option>
          {topics.map(value => <option key={value} value={value}>{value}</option>)}
        </Select>
        <div className="bx-toolbar-spacer" />
        {incoming.length > 0 && (
          <Button size="sm" variant="outline" icon={<Lock size={13} />} onClick={() => setRequestsOpen(true)}>
            {incoming.length} edit {incoming.length === 1 ? "request" : "requests"}
          </Button>
        )}
        <Button size="sm" variant="outline" icon={<GitMerge size={13} />} onClick={() => setMergeOpen(true)}>
          Merge research
        </Button>
        <small className="bx-muted">{visible.length} of {posts.length} entries</small>
      </div>

      {visible.length === 0 ? (
        <Empty
          icon={<BookOpen size={18} />}
          title={posts.length ? "Nothing matches that filter" : "No research yet"}
          description={posts.length ? "Try another search term or topic." : "File the first finding: write it up, attach screenshots, upload a video or paste a YouTube or TikTok link."}
          action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => { setDraft(emptyDraft()); setComposing(true); }}>New research</Button>}
        />
      ) : (
        <div className="bx-grid bx-grid-3">
          {visible.map(post => (
            <button
              key={post.id}
              className="bx-card"
              style={{ textAlign: "left", cursor: "pointer", padding: 0 }}
              onClick={() => setOpenId(post.id)}
            >
              <div className="bx-card-body" style={{ display: "flex", flexDirection: "column", gap: 8, height: "100%" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  {post.pinned && <Badge tone="amber"><Pin size={10} /> Pinned</Badge>}
                  {post.isMine && <Badge tone="green">Yours</Badge>}
                  {post.pendingRequests > 0 && (
                    <Badge tone="red">{post.pendingRequests} edit {post.pendingRequests === 1 ? "ask" : "asks"}</Badge>
                  )}
                  {!post.canEdit && !post.isMine && post.myRequestStatus === "pending" && (
                    <Badge tone="amber">Permission pending</Badge>
                  )}
                  {post.topic && <Badge tone="violet">{post.topic}</Badge>}
                </div>
                <b style={{ fontSize: 14.5, lineHeight: 1.35 }}>{post.title}</b>
                <p className="bx-muted" style={{ fontSize: 12, margin: 0 }}>{post.excerpt || "No text"}</p>
                <div style={{ display: "flex", gap: 10, marginTop: "auto", paddingTop: 8, flexWrap: "wrap", fontSize: 11.5 }}>
                  {post.images > 0 && <span className="bx-muted"><ImagePlus size={12} /> {post.images}</span>}
                  {post.videos > 0 && <span className="bx-muted"><FileVideo size={12} /> {post.videos}</span>}
                  {post.links > 0 && <span className="bx-muted"><Link2 size={12} /> {post.links}</span>}
                  <span className="bx-muted" style={{ marginLeft: "auto" }}>{post.authorName} · {when(post.updatedAt)}</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {composing && (
        <Modal
          title="New research"
          subtitle="Write it up, then add pictures, a video file or video links."
          onClose={() => setComposing(false)}
          wide
          footer={
            <>
              <Button onClick={() => setComposing(false)}>Cancel</Button>
              <Button variant="primary" loading={create.isPending} onClick={submit}>Save research</Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Title">
              <Input value={draft.title} maxLength={200} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="What did you find out?" />
            </Field>
            <Field label="Topic" hint="Optional. Groups related research, e.g. “AI agents” or “Pricing”.">
              <Input value={draft.topic} maxLength={60} onChange={event => setDraft({ ...draft, topic: event.target.value })} placeholder="Research area" />
            </Field>
          </div>
          <Field label="Research notes">
            <Textarea rows={8} value={draft.body} maxLength={60000} onChange={event => setDraft({ ...draft, body: event.target.value })} placeholder="Write your findings, sources and what the team should do with them…" />
          </Field>
          <MediaComposer draft={draft} setDraft={setDraft} busy={busy} onImages={addImages} onVideo={addVideoFile} onLink={addLink} />
        </Modal>
      )}

      {openId !== null && detail.data && (
        <Modal
          title={detail.data.title}
          subtitle={`${detail.data.authorName} · ${when(detail.data.updatedAt)}${detail.data.topic ? ` · ${detail.data.topic}` : ""}`}
          onClose={() => setOpenId(null)}
          wide
          footer={
            <>
              {detail.data.canDelete && (
                <Button variant="danger" icon={<Trash2 size={13} />} loading={remove.isPending} onClick={() => remove.mutate({ id: detail.data!.id })}>
                  Delete
                </Button>
              )}
              {detail.data.canManage && (
                <Button
                  icon={detail.data.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                  loading={update.isPending}
                  onClick={() => update.mutate({ id: detail.data!.id, pinned: !detail.data!.pinned })}
                >
                  {detail.data.pinned ? "Unpin" : "Pin"}
                </Button>
              )}
              {detail.data.canEdit && (
                <Button
                  icon={<Pencil size={13} />}
                  onClick={() => setEditing({ title: detail.data!.title, topic: detail.data!.topic, body: detail.data!.body })}
                >
                  Edit text
                </Button>
              )}
              {!detail.data.canEdit && !detail.data.isMine && (
                <Button
                  icon={<Lock size={13} />}
                  disabled={myAsk?.status === "pending"}
                  onClick={() => {
                    setRequestNote("");
                    setRequestFor({ id: detail.data!.id, title: detail.data!.title });
                  }}
                >
                  {myAsk?.status === "pending" ? "Request pending" : myAsk?.status === "declined" ? "Ask again" : "Request edit permission"}
                </Button>
              )}
              <Button variant="primary" onClick={() => setOpenId(null)}>Close</Button>
            </>
          }
        >
          <div className="bx-permission-note">
            {detail.data.isMine ? <PenLine size={14} /> : <Lock size={14} />}
            <div>
              <b>{detail.data.isMine ? "This research is yours" : `Owned by ${detail.data.authorName}`}</b>
              <p>
                {detail.data.isMine
                  ? "Colleagues can read it and merge it into a diff, but only you edit it — or whoever you approve."
                  : detail.data.canEdit
                    ? "They approved your request, so you can edit this entry and its media."
                    : myAsk?.status === "pending"
                      ? "Your request is waiting for their answer. The entry stays read-only until they approve."
                      : myAsk?.status === "declined"
                        ? "They declined your request. You can ask again with more detail."
                        : "Reading is open to the team. Editing needs the author's permission."}
              </p>
            </div>
          </div>

          {asks.length > 0 && (
            <div className="bx-ask-list">
              {asks.map(ask => (
                <div key={ask.id} className="bx-ask">
                  <div>
                    <b>{ask.requesterName} wants to edit</b>
                    {ask.message && <p>“{ask.message}”</p>}
                  </div>
                  <div className="bx-ask-actions">
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={decideRequest.isPending}
                      onClick={() => decideRequest.mutate({ id: ask.id, status: "declined" })}
                    >
                      Decline
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Check size={12} />}
                      loading={decideRequest.isPending}
                      onClick={() => decideRequest.mutate({ id: ask.id, status: "approved" })}
                    >
                      Approve
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {approvedEditors.length > 0 && (
            <div className="bx-ask" style={{ marginBottom: 12 }}>
              <div>
                <b>Can edit too</b>
                <p>{approvedEditors.map(editor => editor.requesterName).join(", ")}</p>
              </div>
              <div className="bx-ask-actions">
                {approvedEditors.map(editor => (
                  <Button
                    key={editor.id}
                    size="sm"
                    variant="ghost"
                    loading={decideRequest.isPending}
                    onClick={() => decideRequest.mutate({ id: editor.id, status: "revoked" })}
                  >
                    Withdraw {editor.requesterName.split(" ")[0]}
                  </Button>
                ))}
              </div>
            </div>
          )}

          <article style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.6 }}>{detail.data.body}</article>

          {detail.data.canEdit && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
            <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
              {busy === "attach-image" ? <Loader2 size={13} className="bx-spin" /> : <ImagePlus size={13} />} Add picture
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => { void attachImage(event.target.files); event.target.value = ""; }} />
            </label>
            <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
              {busy === "attach-video" ? <Loader2 size={13} className="bx-spin" /> : <Upload size={13} />} Upload video
              <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={event => { void attachVideo(event.target.files?.[0]); event.target.value = ""; }} />
            </label>
            <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
              {busy === "attach-document" ? <Loader2 size={13} className="bx-spin" /> : <Upload size={13} />} Upload document
              <input type="file" accept="application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/csv" hidden onChange={event => { void attachDocument(event.target.files?.[0]); event.target.value = ""; }} />
            </label>
            <AddLinkInline onAdd={url => attach.mutate({ postId: openId, kind: "link", url })} loading={attach.isPending} />
          </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 14 }}>
            {detail.data.assets.filter(asset => asset.kind === "image").length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 8 }}>
                {detail.data.assets.filter(asset => asset.kind === "image").map(asset => (
                  <div key={asset.id} style={{ position: "relative" }}>
                    <img
                      src={`/api/research/assets/${asset.id}`}
                      alt={asset.fileName ?? "Research picture"}
                      loading="lazy"
                      style={{ width: "100%", height: 140, objectFit: "cover", borderRadius: 10, border: "1px solid var(--bx-line)" }}
                    />
                    {detail.data!.canEdit && (
                      <button
                        className="bx-icon-btn"
                        aria-label="Remove picture"
                        style={{ position: "absolute", top: 6, right: 6, background: "rgba(0,0,0,0.55)", color: "#fff" }}
                        onClick={() => removeAsset.mutate({ id: asset.id })}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {detail.data.assets.filter(asset => asset.kind === "video").map(asset => (
              <div key={asset.id}>
                <video controls preload="metadata" src={`/api/research/assets/${asset.id}`} style={{ width: "100%", borderRadius: 10, background: "#000" }} />
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
                  <small className="bx-muted"><FileVideo size={11} /> {asset.fileName ?? "Uploaded video"} {size(asset.sizeBytes)}</small>
                  {detail.data!.canEdit && (
                    <button className="bx-link" style={{ fontSize: 11 }} onClick={() => removeAsset.mutate({ id: asset.id })}>Remove</button>
                  )}
                </div>
              </div>
            ))}

            {detail.data.assets.filter(asset => asset.kind === "document").map(asset => (
              <div key={asset.id} className="bx-card">
                <div className="bx-card-body" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <FileText size={16} />
                  <a href={`/api/research/assets/${asset.id}`} target="_blank" rel="noreferrer" className="bx-link" style={{ fontSize: 12, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {asset.fileName ?? "Document"}
                  </a>
                  <small className="bx-muted">{size(asset.sizeBytes)}</small>
                  {detail.data!.canEdit && (
                    <button className="bx-link" style={{ fontSize: 11 }} onClick={() => removeAsset.mutate({ id: asset.id })}>Remove</button>
                  )}
                </div>
              </div>
            ))}

            {detail.data.assets.filter(asset => asset.kind === "link").map(asset => {
              const meta = asset as typeof asset & { embedUrl?: string | null };
              return (
                <div key={asset.id} className="bx-card">
                  <div className="bx-card-body" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <Badge tone={meta.embedUrl ? "red" : "blue"}>{PROVIDER_LABELS[asset.provider] ?? "Link"}</Badge>
                      <a href={asset.url ?? "#"} target="_blank" rel="noreferrer" className="bx-link" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {asset.url}
                      </a>
                      {detail.data!.canEdit && (
                        <button className="bx-link" style={{ fontSize: 11, marginLeft: "auto" }} onClick={() => removeAsset.mutate({ id: asset.id })}>Remove</button>
                      )}
                    </div>
                    {meta.embedUrl ? (
                      <div style={{ position: "relative", paddingTop: "56.25%", borderRadius: 10, overflow: "hidden", background: "#000" }}>
                        <iframe
                          src={meta.embedUrl}
                          title={asset.url ?? "Video"}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
                        />
                      </div>
                    ) : (
                      <a href={asset.url ?? "#"} target="_blank" rel="noreferrer" className="bx-btn bx-btn-sm bx-btn-outline" style={{ alignSelf: "flex-start" }}>
                        <Play size={12} /> Open link
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Modal>
      )}

      {editing && openId !== null && (
        <Modal
          title="Edit research"
          onClose={() => setEditing(null)}
          wide
          footer={
            <>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={update.isPending}
                onClick={() => update.mutate({ id: openId, title: editing.title, topic: editing.topic, body: editing.body })}
              >
                Save changes
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Title"><Input value={editing.title} maxLength={200} onChange={event => setEditing({ ...editing, title: event.target.value })} /></Field>
            <Field label="Topic"><Input value={editing.topic} maxLength={60} onChange={event => setEditing({ ...editing, topic: event.target.value })} /></Field>
          </div>
          <Field label="Research notes">
            <Textarea rows={10} value={editing.body} maxLength={60000} onChange={event => setEditing({ ...editing, body: event.target.value })} />
          </Field>
        </Modal>
      )}

      {requestFor && (
        <Modal
          title="Request permission to edit"
          subtitle={`“${requestFor.title}” belongs to its author, so only they can let you change it.`}
          onClose={() => setRequestFor(null)}
          footer={
            <>
              <Button onClick={() => setRequestFor(null)}>Cancel</Button>
              <Button
                variant="primary"
                icon={<Lock size={13} />}
                loading={requestEdit.isPending}
                onClick={() => requestEdit.mutate({ postId: requestFor.id, message: requestNote.trim() || undefined })}
              >
                Send request
              </Button>
            </>
          }
        >
          <Field label="Why do you need to edit it?" hint="Optional. A specific note gets answered faster.">
            <Textarea
              rows={4}
              maxLength={500}
              value={requestNote}
              onChange={event => setRequestNote(event.target.value)}
              placeholder="I want to add the pricing we agreed today, and fix the supplier link…"
            />
          </Field>
          <p className="bx-muted" style={{ marginBottom: 0 }}>
            The author gets a notification and can approve or decline. Until they do, the entry stays read-only for you.
          </p>
        </Modal>
      )}

      {requestsOpen && (
        <Modal
          title="Edit requests"
          subtitle="Colleagues asking for the pen on your research — and the ones you are waiting on."
          onClose={() => setRequestsOpen(false)}
          wide
          footer={<Button variant="primary" onClick={() => setRequestsOpen(false)}>Done</Button>}
        >
          <div className="bx-permission-note">
            <Lock size={14} />
            <div>
              <b>Only the author edits their research</b>
              <p>Approving lets a colleague edit that entry and its media until you withdraw it from the entry itself.</p>
            </div>
          </div>

          {incoming.length === 0 ? (
            <Empty
              icon={<Lock size={18} />}
              title="No requests waiting"
              description="When a colleague asks to edit your research, it lands here."
            />
          ) : (
            <div className="bx-ask-list">
              {incoming.map(ask => (
                <div key={ask.id} className="bx-ask">
                  <div>
                    <b>{ask.requesterName} · {ask.postTitle}</b>
                    {ask.message && <p>“{ask.message}”</p>}
                    <small className="bx-muted">{when(ask.createdAt)}</small>
                  </div>
                  <div className="bx-ask-actions">
                    <Button size="sm" variant="ghost" onClick={() => setOpenId(ask.postId)}>Open entry</Button>
                    <Button size="sm" variant="ghost" loading={decideRequest.isPending} onClick={() => decideRequest.mutate({ id: ask.id, status: "declined" })}>Decline</Button>
                    <Button size="sm" variant="primary" icon={<Check size={12} />} loading={decideRequest.isPending} onClick={() => decideRequest.mutate({ id: ask.id, status: "approved" })}>Approve</Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {outgoing.length > 0 && (
            <div className="bx-merge-list">
              <b>You asked for</b>
              {outgoing.map(ask => (
                <div key={ask.id} className="bx-merge-row" style={{ cursor: "default" }}>
                  <span>{ask.postTitle}<small><Clock size={11} /> {ask.status} · {when(ask.createdAt)}</small></span>
                  <Badge tone={ask.status === "approved" ? "green" : ask.status === "declined" ? "red" : "amber"}>{ask.status}</Badge>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}

      {mergeOpen && (
        <Modal
          title="Merge research"
          subtitle="A merged copy appears as a diff file. Both originals stay exactly as their authors wrote them."
          onClose={() => setMergeOpen(false)}
          wide
          footer={
            <>
              <Button onClick={() => setMergeOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                icon={<GitMerge size={13} />}
                loading={createMerge.isPending}
                disabled={!mergeLeft || !mergeRight || mergeLeft === mergeRight}
                onClick={() => createMerge.mutate({ leftId: mergeLeft as number, rightId: mergeRight as number })}
              >
                Create merged diff
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="First entry">
              <Select value={mergeLeft ?? ""} onChange={event => setMergeLeft(Number(event.target.value) || null)}>
                <option value="">Choose an entry…</option>
                {posts.map(post => <option key={post.id} value={post.id}>{post.title} · {post.authorName}</option>)}
              </Select>
            </Field>
            <Field label="Second entry">
              <Select value={mergeRight ?? ""} onChange={event => setMergeRight(Number(event.target.value) || null)}>
                <option value="">Choose an entry…</option>
                {posts.map(post => <option key={post.id} value={post.id}>{post.title} · {post.authorName}</option>)}
              </Select>
            </Field>
          </div>
          <p className="bx-muted">
            The merge only reads both entries: it writes a unified diff and asks the AI editor for one combined summary. Nothing is copied over the originals.
          </p>

          {(merges.data ?? []).length > 0 && (
            <div className="bx-merge-list">
              <b>Earlier merges</b>
              {(merges.data ?? []).map(merge => (
                <button
                  key={merge.id}
                  className="bx-merge-row"
                  onClick={() => { setMergeOpen(false); setMergeId(merge.id); }}
                >
                  <span>
                    {merge.title}
                    <small>{merge.createdByName} · {when(merge.createdAt)}</small>
                  </span>
                  <Badge tone={merge.hasSummary ? "green" : "amber"}>{merge.hasSummary ? "Summarised" : "Diff only"}</Badge>
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}

      {mergeId !== null && (
        <Modal
          title={mergeDetail.data?.title ?? "Merged research"}
          subtitle={
            mergeDetail.data
              ? `${mergeDetail.data.createdByName} · ${when(mergeDetail.data.createdAt)} · ${mergeDetail.data.stats.added} added, ${mergeDetail.data.stats.removed} removed`
              : "Reading the merged copy"
          }
          onClose={() => setMergeId(null)}
          wide
          footer={
            <>
              <Button icon={<Download size={13} />} disabled={!mergeDetail.data} onClick={downloadDiff}>
                Download .diff
              </Button>
              <Button
                icon={<GitMerge size={13} />}
                loading={summarise.isPending}
                onClick={() => summarise.mutate({ id: mergeId })}
              >
                {mergeDetail.data?.summary ? "Rewrite summary" : "Draft summary"}
              </Button>
              <Button variant="primary" onClick={() => setMergeId(null)}>Close</Button>
            </>
          }
        >
          {mergeDetail.isLoading ? (
            <Loading label="Reading the merged copy" />
          ) : !mergeDetail.data ? (
            <Empty icon={<GitMerge size={18} />} title="Merge unavailable" description="That merged copy could not be read." />
          ) : (
            <>
              <div className="bx-permission-note">
                <GitMerge size={14} />
                <div>
                  <b>Merged copy, not a rewrite</b>
                  <p>Both originals are untouched. This record holds the diff file and the editor's summary only.</p>
                </div>
              </div>

              <div className="bx-summary-panel">
                <div className="bx-summary-head">
                  <b><GitMerge size={13} /> Merged summary</b>
                  {mergeDetail.data.summaryModel && <small>{mergeDetail.data.summaryModel}</small>}
                </div>
                {summarise.isPending ? (
                  <div className="bx-loading" style={{ padding: "20px 0" }}>
                    <Loader2 size={15} className="bx-spin" /> Reading both entries…
                  </div>
                ) : mergeDetail.data.summary ? (
                  <pre className="bx-summary-text">{mergeDetail.data.summary}</pre>
                ) : (
                  <p className="bx-muted">
                    No summary yet. The AI editor reads both entries and writes the single best version of the two.
                  </p>
                )}
              </div>

              <div className="bx-diff-head">
                <b>Diff file</b>
                <small>{mergeDetail.data.stats.hunks} hunks · +{mergeDetail.data.stats.added} / −{mergeDetail.data.stats.removed}</small>
              </div>
              <pre className="bx-diff">
                {mergeDetail.data.diff.split("\n").map((line, index) => (
                  <div
                    key={index}
                    className={cls(
                      "bx-diff-line",
                      line.startsWith("@@") && "hunk",
                      line.startsWith("+") && !line.startsWith("+++") && "add",
                      line.startsWith("-") && !line.startsWith("---") && "remove",
                      line.startsWith("#") && "meta"
                    )}
                  >
                    {line || " "}
                  </div>
                ))}
              </pre>
            </>
          )}
        </Modal>
      )}
    </>
  );
}

function MediaComposer({
  draft,
  setDraft,
  busy,
  onImages,
  onVideo,
  onLink,
}: {
  draft: Draft;
  setDraft: (next: Draft) => void;
  busy: string | null;
  onImages: (files: FileList | null) => Promise<void>;
  onVideo: (file: File | undefined) => Promise<void>;
  onLink: (value: string) => void;
}) {
  return (
    <div className="bx-card" style={{ marginTop: 4 }}>
      <div className="bx-card-body" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
            {busy === "images" ? <Loader2 size={13} className="bx-spin" /> : <ImagePlus size={13} />} Add pictures
            <input type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={event => { void onImages(event.target.files); event.target.value = ""; }} />
          </label>
          <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
            {busy === "video" ? <Loader2 size={13} className="bx-spin" /> : <Upload size={13} />} Upload video (20 MB max)
            <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={event => { void onVideo(event.target.files?.[0]); event.target.value = ""; }} />
          </label>
          <AddLinkInline onAdd={onLink} />
        </div>

        {draft.images.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {draft.images.map((image, index) => (
              <div key={`${image.name}-${index}`} style={{ position: "relative" }}>
                <img
                  src={`data:${image.mimeType};base64,${image.data}`}
                  alt={image.name}
                  style={{ width: 78, height: 78, objectFit: "cover", borderRadius: 8, border: "1px solid var(--bx-line)" }}
                />
                <button
                  className="bx-icon-btn"
                  aria-label="Remove picture"
                  style={{ position: "absolute", top: 2, right: 2, background: "rgba(0,0,0,0.55)", color: "#fff" }}
                  onClick={() => setDraft({ ...draft, images: draft.images.filter((_, i) => i !== index) })}
                >
                  <X size={11} />
                </button>
              </div>
            ))}
          </div>
        )}

        {draft.video && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <FileVideo size={14} /> {draft.video.fileName}
            <button className="bx-link" style={{ fontSize: 11 }} onClick={() => setDraft({ ...draft, video: null })}>Remove</button>
          </div>
        )}

        {draft.links.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {draft.links.map(link => (
              <div key={link} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                <Link2 size={13} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{link}</span>
                <button
                  className="bx-link"
                  style={{ fontSize: 11, marginLeft: "auto" }}
                  onClick={() => setDraft({ ...draft, links: draft.links.filter(value => value !== link) })}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        <small className="bx-muted">
          Pictures are resized in your browser. Uploaded video is capped at 20 MB; for longer video paste a YouTube, TikTok, Vimeo or Facebook link.
        </small>
      </div>
    </div>
  );
}

function AddLinkInline({ onAdd, loading }: { onAdd: (url: string) => void; loading?: boolean }) {
  const [value, setValue] = useState("");
  const submit = () => {
    onAdd(value);
    setValue("");
  };
  return (
    <div style={{ display: "flex", gap: 6, flex: 1, minWidth: 240 }}>
      <Input
        value={value}
        onChange={event => setValue(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); submit(); } }}
        placeholder="Paste a YouTube, TikTok, Vimeo… link"
      />
      <Button size="sm" icon={loading ? <Loader2 size={13} className="bx-spin" /> : <Link2 size={13} />} onClick={submit} disabled={!value.trim()}>
        Add link
      </Button>
    </div>
  );
}
