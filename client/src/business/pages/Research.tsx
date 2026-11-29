import { useMemo, useState } from "react";
import {
  BookOpen,
  FileVideo,
  ImagePlus,
  Link2,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Empty, Field, Input, Loading, Modal, PageHeader, Select, Textarea } from "../ui";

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

  const detail = trpc.research.get.useQuery({ id: openId ?? 0 }, { enabled: openId !== null });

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
              {detail.data.canManage && (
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
              {detail.data.canManage && (
                <Button
                  icon={<Pencil size={13} />}
                  onClick={() => setEditing({ title: detail.data!.title, topic: detail.data!.topic, body: detail.data!.body })}
                >
                  Edit text
                </Button>
              )}
              <Button variant="primary" onClick={() => setOpenId(null)}>Close</Button>
            </>
          }
        >
          <article style={{ whiteSpace: "pre-wrap", fontSize: 13.5, lineHeight: 1.6 }}>{detail.data.body}</article>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
            <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
              {busy === "attach-image" ? <Loader2 size={13} className="bx-spin" /> : <ImagePlus size={13} />} Add picture
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={event => { void attachImage(event.target.files); event.target.value = ""; }} />
            </label>
            <label className="bx-btn bx-btn-sm bx-btn-outline" style={{ cursor: "pointer" }}>
              {busy === "attach-video" ? <Loader2 size={13} className="bx-spin" /> : <Upload size={13} />} Upload video
              <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={event => { void attachVideo(event.target.files?.[0]); event.target.value = ""; }} />
            </label>
            <AddLinkInline onAdd={url => attach.mutate({ postId: openId, kind: "link", url })} loading={attach.isPending} />
          </div>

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
                    {detail.data!.canManage && (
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
                  {detail.data!.canManage && (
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
                      {detail.data!.canManage && (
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
