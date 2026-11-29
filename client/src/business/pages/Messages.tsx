import { useEffect, useRef, useState } from "react";
import { Megaphone, MessagesSquare, Send } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { initials, relativeTime } from "../format";
import { Badge, Card, Empty, Loading, PageHeader, Textarea, cls } from "../ui";

export default function Messages() {
  const utils = trpc.useUtils();
  const overview = trpc.messages.overview.useQuery(undefined, { refetchInterval: 30000 });
  /** null means the team broadcast channel. */
  const [active, setActive] = useState<number | null>(null);
  const [body, setBody] = useState("");
  const thread = trpc.messages.thread.useQuery({ memberId: active }, { refetchInterval: 15000 });
  const log = useRef<HTMLDivElement | null>(null);

  const send = trpc.messages.send.useMutation({
    onSuccess: async () => {
      setBody("");
      await Promise.all([utils.messages.thread.invalidate(), utils.messages.overview.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const markRead = trpc.messages.markRead.useMutation({
    onSuccess: () => void utils.messages.overview.invalidate(),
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

  useEffect(() => setBody(""), [active]);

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
                    <p>{message.body}</p>
                    <small>{relativeTime(message.createdAt)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}

          {thread.data?.canPost ? (
            <form
              className="bx-chat-form"
              onSubmit={event => {
                event.preventDefault();
                const text = body.trim();
                if (!text || send.isPending) return;
                send.mutate({ body: text, recipientUserId: active });
              }}
            >
              <Textarea
                value={body}
                rows={2}
                maxLength={4000}
                placeholder={active ? "Write a private message…" : "Broadcast to the whole team…"}
                onChange={event => setBody(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
              />
              <button
                className="bx-send"
                type="submit"
                aria-label="Send message"
                disabled={!body.trim() || send.isPending}
              >
                <Send size={16} />
              </button>
            </form>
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
