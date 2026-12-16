import { useEffect, useRef, useState } from "react";
import { FileText, FileVideo, Image as ImageIcon, Megaphone, MessagesSquare, Paperclip, Send, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { initials, relativeTime } from "../format";
import { Badge, Card, Empty, Loading, PageHeader, Textarea, cls } from "../ui";

/**
 * Half-written messages are kept per conversation in this browser, so navigating away, refreshing
 * or closing the tab does not throw away what was typed. The key carries the member id so two
 * people sharing a laptop never see each other's drafts.
 */
const DRAFT_PREFIX = "agentplus.messageDraft";

const draftKey = (userId: number, conversation: number | null): string =>
  `${DRAFT_PREFIX}.${userId}.${conversation ?? "broadcast"}`;

function readDraft(userId: number | null, conversation: number | null): string {
  if (!userId) return "";
  try {
    return localStorage.getItem(draftKey(userId, conversation)) ?? "";
  } catch {
    return "";
  }
}

function stripDataUrl(value: string): string {
  return value.includes(",") ? value.slice(value.indexOf(",") + 1) : value;
}
function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(stripDataUrl(String(reader.result ?? "")));
    reader.onerror = () => reject(new Error("That file could not be read"));
    reader.readAsDataURL(file);
  });
}

function writeDraft(userId: number | null, conversation: number | null, text: string): void {
  if (!userId) return;
  try {
    if (text) localStorage.setItem(draftKey(userId, conversation), text);
    else localStorage.removeItem(draftKey(userId, conversation));
  } catch {
    // A private window without storage simply keeps the draft for this page visit.
  }
}

export default function Messages() {
  const utils = trpc.useUtils();
  const auth = useAuth();
  const meId = auth.user?.id ?? null;
  // Visible-tab polling only, at most every thirty minutes: a hidden tab does not poll, so an open
  // background tab never bills a function invocation. Sends and reads invalidate straight away.
  const overview = trpc.messages.overview.useQuery(undefined, {
    refetchInterval: 1800000,
    refetchIntervalInBackground: false,
  });
  /** null means the team broadcast channel. */
  const [active, setActive] = useState<number | null>(null);
  const [body, setBody] = useState("");
  const [pending, setPending] = useState<{ kind: "image" | "video" | "document"; data: string; mimeType: string; fileName: string }[]>([]);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const thread = trpc.messages.thread.useQuery(
    { memberId: active },
    {
      // A visible tab checks at most every five minutes; a hidden tab does not poll.
      // Sending and reading refresh straight away, and the tab refreshes when it becomes visible.
      refetchInterval: () =>
        typeof document !== "undefined" && document.visibilityState === "visible" ? 300_000 : false,
      refetchIntervalInBackground: false,
    }
  );
  const log = useRef<HTMLDivElement | null>(null);

  const send = trpc.messages.send.useMutation({
    onSuccess: async () => {
      setBody("");
      setPending([]);
      writeDraft(meId, active, "");
      await Promise.all([utils.messages.thread.invalidate(), utils.messages.overview.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const markRead = trpc.messages.markRead.useMutation({
    // Reading the thread also reads its bell rows on the server, so refresh both counters.
    onSuccess: () =>
      void Promise.all([utils.messages.overview.invalidate(), utils.business.notifications.list.invalidate()]),
  });

  const messages = thread.data?.messages ?? [];

  useEffect(() => {
    const unread = messages.filter(message => !message.mine).map(message => message.id);
    if (unread.length > 0) markRead.mutate({ ids: unread.slice(-100) });
    // Only reacts to a new set of messages, not to the mutation object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread.data]);

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length, active]);

  // Switching conversation loads that conversation's draft instead of clearing what was typed.
  useEffect(() => {
    setBody(readDraft(meId, active));
  }, [active, meId]);

  if (overview.isLoading) return <Loading label="Loading messages" />;
  if (overview.error) {
    return (
      <Empty
        icon={<MessagesSquare size={18} />}
        title="Messages unavailable"
        description={overview.error.message}
      />
    );
  }

  const data = overview.data;
  const unreadTotal =
    (data?.broadcast.unread ?? 0) + (data?.contacts ?? []).reduce((total, contact) => total + contact.unread, 0);
  const activeContact = data?.contacts.find(contact => contact.userId === active);
  const title = active ? activeContact?.name ?? "Team member" : "Team broadcast";

  return (
    <>
      <PageHeader
        eyebrow="Team"
        title="Messages"
        description="Private conversations between teammates, plus broadcasts from owners and admins."
        actions={unreadTotal > 0 ? <Badge tone="red">{unreadTotal} unread</Badge> : undefined}
      />

      <div className="bx-msg-layout">
        <Card title="Conversations" subtitle="Private and workspace-wide" flush>
          <div className="bx-msg-list">
            <button
              className={cls("bx-msg-convo broadcast", active === null && "active")}
              onClick={() => setActive(null)}
            >
              <span className="bx-msg-avatar"><Megaphone size={14} /></span>
              <span className="bx-msg-convo-copy">
                <b>
                  Team broadcast
                  {data && data.broadcast.unread > 0 && <Badge tone="red">{data.broadcast.unread}</Badge>}
                </b>
                <small>
                  {data?.broadcast.lastMessage
                    ? `${data.broadcast.lastSender ?? "Team"}: ${data.broadcast.lastMessage}`
                    : "No broadcasts yet"}
                </small>
              </span>
            </button>

            {(data?.contacts ?? []).map(contact => (
              <button
                key={contact.userId}
                className={cls("bx-msg-convo", active === contact.userId && "active")}
                onClick={() => setActive(contact.userId)}
              >
                <span className="bx-msg-avatar">{initials(contact.name)}</span>
                <span className="bx-msg-convo-copy">
                  <b>
                    {contact.name}
                    {contact.unread > 0 && <Badge tone="red">{contact.unread}</Badge>}
                  </b>
                  <small>{contact.lastMessage ?? contact.title ?? contact.email ?? "No messages yet"}</small>
                </span>
              </button>
            ))}

            {(data?.contacts ?? []).length === 0 && (
              <p className="bx-muted" style={{ padding: "12px 10px", fontSize: 11.5 }}>
                No other member has the team messages module yet.
              </p>
            )}
          </div>
        </Card>

        <Card title={title} subtitle={thread.data?.subtitle} flush>
          {thread.isLoading ? (
            <Loading label="Loading conversation" />
          ) : (thread.data?.messages ?? []).length === 0 ? (
            <Empty
              icon={<MessagesSquare size={18} />}
              title={active ? `No messages with ${title} yet` : "No broadcasts yet"}
              description={
                active
                  ? "Say hello — only the two of you can read this conversation."
                  : "Owners and admins can post an announcement to the whole workspace here."
              }
            />
          ) : (
            <div className="bx-msg-thread" ref={log}>
              {messages.map(message => (
                <div key={message.id} className={cls("bx-msg", message.mine && "user")}>
                  <div className="bx-msg-avatar">{initials(message.senderName)}</div>
                  <div className="bx-msg-body">
                    {!message.mine && <b className="bx-msg-sender">{message.senderName}</b>}
                    {message.body ? <p>{message.body}</p> : null}
                    {(message.attachments ?? []).length > 0 && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 4 }}>
                        {(message.attachments ?? []).map((a: any) => {
                          const url = `/api/messages/attachments/${a.id}`;
                          if (a.kind === "image") return <img key={a.id} src={url} alt={a.fileName ?? "image"} style={{ maxWidth: 240, borderRadius: 8, border: "1px solid var(--bx-line)" }} />;
                          if (a.kind === "video") return <video key={a.id} controls preload="metadata" src={url} style={{ maxWidth: 320, borderRadius: 8 }} />;
                          return (
                            <a key={a.id} href={url} target="_blank" rel="noreferrer" className="bx-link" style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}>
                              <FileText size={12} /> {a.fileName ?? "Document"}
                            </a>
                          );
                        })}
                      </div>
                    )}
                    <small>{relativeTime(message.createdAt)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}

          {thread.data?.canPost ? (
            <>
            <form
              className="bx-chat-form"
              onSubmit={event => {
                event.preventDefault();
                const text = body.trim();
                if ((!text && pending.length === 0) || send.isPending) return;
                send.mutate({ body: text || null, recipientUserId: active, attachments: pending });
              }}
            >
              <Textarea
                value={body}
                rows={2}
                maxLength={4000}
                placeholder={active ? "Write a private message…" : "Broadcast to the whole team…"}
                onChange={event => {
                  setBody(event.target.value);
                  writeDraft(meId, active, event.target.value);
                }}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              {pending.length > 0 && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "6px 12px 0" }}>
                  {pending.map((p, idx) => (
                    <span key={idx} className="bx-badge" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      {p.kind === "image" ? <ImageIcon size={11} /> : p.kind === "video" ? <FileVideo size={11} /> : <FileText size={11} />}
                      <span style={{ maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.fileName}</span>
                      <button type="button" onClick={() => setPending(current => current.filter((_, i) => i !== idx))} style={{ border: "none", background: "transparent", cursor: "pointer", padding: 0 }}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <label className="bx-send" style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" }} aria-label="Attach file" title="Attach image, document or video">
                <Paperclip size={16} />
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,video/mp4,video/webm,video/quicktime"
                  hidden
                  onChange={async event => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    if (file.size > 20 * 1024 * 1024) { toast.error("Files must be 20 MB or smaller"); return; }
                    try {
                      const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "document";
                      const data = await readBase64(file);
                      setPending(current => [...current, { kind, data, mimeType: file.type || "application/octet-stream", fileName: file.name }]);
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "That file could not be added");
                    }
                  }}
                />
              </label>
              <button
                className="bx-send"
                type="submit"
                aria-label="Send message"
                disabled={(!body.trim() && pending.length === 0) || send.isPending}
              >
                <Send size={16} />
              </button>
            </form>
              {body.trim().length > 0 && (
                <small className="bx-muted" style={{ display: "block", padding: "0 16px 10px" }}>
                  Draft saved on this device — it will still be here when you come back.
                </small>
              )}
            </>
          ) : (
            <div className="bx-chat-form">
              <small className="bx-muted">
                Only owners and admins can post to the team broadcast. You can still message teammates privately.
              </small>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
