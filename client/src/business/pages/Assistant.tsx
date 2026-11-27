import { useEffect, useRef, useState } from "react";
import { ArrowUp, Brain, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button, Card, PageHeader } from "../ui";

type ActionProposal = {
  intent: "client.create" | "client.delete" | "invoice.create" | "invoice.delete" | "payment.create";
  summary: string;
  confirmLabel: string;
  payload: Record<string, unknown>;
};
type Reply = { answer: string; bullets: string[]; kind: string; data?: { label: string; value: string }[]; action?: ActionProposal };
type Message = { role: "user" | "assistant"; text: string; reply?: Reply; handled?: boolean };
type HistoryRow = { id: number; role: "user" | "assistant"; content: string; reply: Reply | null; createdAt: string | Date };

const EXAMPLES = [
  "How much revenue did we generate this month?",
  "Which clients have outstanding balances?",
  "JM paid 500",
  "Settle INV-2026-003 in full",
  "Create an invoice for JM for the Business Website due in 14 days",
  "What is our price list?",
  'Create a client named "Nova Labs" with email hello@novalabs.sg',
  "How much have we spent on APIs?",
  "Which projects are overdue?",
  "Summarise our business performance this quarter.",
];

const greeting = (name?: string | null): Message => ({
  role: "assistant",
  text: `Hello ${name?.split(" ")[0] ?? "there"} — I remember our conversation, read this workspace's live records and stay inside your role's permissions. I never invent figures.`,
});

export default function Assistant() {
  const session = trpc.business.session.useQuery();
  const history = trpc.assistant.history.useQuery(undefined, { refetchOnWindowFocus: false });
  const [messages, setMessages] = useState<Message[]>([greeting(session.data?.user.name)]);
  const [restored, setRestored] = useState(false);
  const [question, setQuestion] = useState("");
  const [confirming, setConfirming] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const utils = trpc.useUtils();

  useEffect(() => {
    if (restored || !history.data) return;
    const rows = history.data as HistoryRow[];
    if (rows.length > 0) {
      setMessages(current => [
        current[0],
        ...rows.map(row => ({
          role: row.role,
          text: row.content,
          reply: row.reply ?? undefined,
          handled: Boolean(row.reply?.action),
        })),
      ]);
      requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight }));
    }
    setRestored(true);
  }, [history.data, restored]);

  const ask = trpc.assistant.ask.useMutation({
    onSuccess: reply => {
      setMessages(current => [...current, { role: "assistant", text: reply.answer, reply }]);
      requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }));
    },
    onError: error => toast.error(error.message),
  });

  const execute = trpc.assistant.execute.useMutation();
  const clearHistory = trpc.assistant.clearHistory.useMutation({
    onSuccess: async () => {
      setMessages([greeting(session.data?.user.name)]);
      await utils.assistant.history.invalidate();
      toast.success("Conversation cleared");
    },
    onError: error => toast.error(error.message),
  });

  const refreshData = async () => {
    await Promise.all([
      utils.business.clients.list.invalidate(),
      utils.business.clients.get.invalidate(),
      utils.business.documents.list.invalidate(),
      utils.business.documents.get.invalidate(),
      utils.business.projects.get.invalidate(),
      utils.business.projects.list.invalidate(),
      utils.business.dashboard.invalidate(),
      utils.business.search.invalidate(),
      utils.business.transactions.summary.invalidate(),
      utils.assistant.history.invalidate(),
    ]);
  };

  const confirm = (index: number, action: ActionProposal) => {
    setConfirming(index);
    execute.mutate(
      { intent: action.intent, payload: action.payload } as never,
      {
        onSuccess: async data => {
          setMessages(current =>
            current.map((message, i) => (i === index ? { ...message, handled: true } : message)).concat({
              role: "assistant",
              text: data.answer,
            })
          );
          await refreshData();
          toast.success("Done");
        },
        onError: error => {
          toast.error(error.message);
          setMessages(current =>
            current.map((message, i) => (i === index ? { ...message, handled: true } : message)).concat({
              role: "assistant",
              text: `I could not do that: ${error.message}`,
            })
          );
        },
        onSettled: () => setConfirming(null),
      }
    );
  };

  const dismiss = (index: number) =>
    setMessages(current => current.map((message, i) => (i === index ? { ...message, handled: true } : message)));

  const send = (text?: string) => {
    const value = (text ?? question).trim();
    if (value.length < 2) return;
    setMessages(current => [...current, { role: "user", text: value }]);
    setQuestion("");
    ask.mutate({ question: value });
    requestAnimationFrame(() => scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }));
  };

  return (
    <>
      <PageHeader
        eyebrow="Business intelligence"
        title="AI assistant"
        description="Ask in plain English. Answers come from your live transactions, invoices, clients and projects — and it remembers your conversation."
        actions={
          <div className="bx-memory-chip" title="Conversation memory is stored for your account in this workspace">
            <Brain size={14} /> Memory on
          </div>
        }
      />

      <div className="bx-grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 300px", gap: 14, alignItems: "start" }}>
        <Card flush className="bx-chat-card">
          <div className="bx-chat" ref={scroller}>
            {messages.map((message, index) => (
              <div key={index} className={message.role === "user" ? "bx-msg user" : "bx-msg"}>
                <span className="bx-msg-avatar">{message.role === "user" ? "You" : <Sparkles size={14} />}</span>
                <div className="bx-msg-body">
                  <p>{message.text}</p>
                  {message.reply?.data && message.reply.data.length > 0 && (
                    <div className="bx-msg-data">
                      {message.reply.data.map(row => (
                        <div key={row.label}><span>{row.label}</span><b>{row.value}</b></div>
                      ))}
                    </div>
                  )}
                  {message.reply?.bullets && message.reply.bullets.length > 0 && (
                    <ul>
                      {message.reply.bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}
                    </ul>
                  )}
                  {message.reply?.action && !message.handled && (
                    <div className="bx-callout" style={{ marginTop: 8 }}>
                      <b>{message.reply.action.summary}</b>
                      <div style={{ display: "flex", gap: 6, marginTop: 7 }}>
                        <Button
                          size="sm"
                          variant={message.reply.action.intent.endsWith("delete") ? "danger" : "primary"}
                          loading={confirming === index && execute.isPending}
                          onClick={() => confirm(index, message.reply!.action!)}
                        >
                          {message.reply.action.confirmLabel}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => dismiss(index)} disabled={confirming === index}>Cancel</Button>
                      </div>
                    </div>
                  )}
                  {message.reply?.action && message.handled && (
                    <p className="bx-muted" style={{ fontSize: 11 }}>Proposal handled — nothing else will run.</p>
                  )}
                </div>
              </div>
            ))}
            {ask.isPending && (
              <div className="bx-msg">
                <span className="bx-msg-avatar"><Sparkles size={14} /></span>
                <div className="bx-msg-body"><p className="bx-muted" style={{ display: "flex", gap: 6, alignItems: "center" }}><Loader2 size={13} className="bx-spin" /> Reading your records…</p></div>
              </div>
            )}
          </div>

          <form
            className="bx-chat-form"
            onSubmit={event => { event.preventDefault(); send(); }}
          >
            <textarea
              className="bx-input bx-textarea"
              style={{ minHeight: 44 }}
              value={question}
              rows={2}
              placeholder="Ask a question, or say: JM paid 500 on INV-2026-003"
              onChange={event => setQuestion(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
            />
            <button className="bx-send" type="submit" disabled={ask.isPending || question.trim().length < 2} aria-label="Send question">
              <ArrowUp size={16} />
            </button>
          </form>
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Try asking" subtitle="Each question is answered from your data">
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {EXAMPLES.map(example => (
                <button key={example} className="bx-example" onClick={() => send(example)} disabled={ask.isPending}>
                  {example}
                </button>
              ))}
            </div>
          </Card>
          <Card title="How it works">
            <ul className="bx-notes">
              <li>Queries run against the same SQL records as the rest of the workspace.</li>
              <li>Figures respect your role — staff and project managers cannot see financial answers.</li>
              <li>It remembers earlier messages, so a first name or “they paid” is enough.</li>
              <li>It can record payments, create clients and draft invoices, and delete them — only after you approve.</li>
              <li>Invoice amounts follow the price list in Services, so quotes match your published pricing.</li>
              <li>Periods are understood from the question: this month, last month, quarter, year, last 30 days.</li>
            </ul>
            <Button
              variant="ghost"
              size="sm"
              style={{ marginTop: 8 }}
              loading={clearHistory.isPending}
              onClick={() => clearHistory.mutate()}
            >
              Clear conversation
            </Button>
          </Card>
        </div>
      </div>
    </>
  );
}
