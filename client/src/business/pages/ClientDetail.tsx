import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { ArrowLeft, CalendarClock, CheckCircle2, FileText, FolderKanban, Landmark, MessageSquarePlus, Pencil, Plus, Users } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { CLIENT_TYPES, money, shortDate } from "../format";
import { Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Textarea } from "../ui";

const NOTE_KINDS = [
  { value: "note", label: "Internal note" },
  { value: "call", label: "Call" },
  { value: "email", label: "Email" },
  { value: "meeting", label: "Meeting" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "follow_up", label: "Follow-up" },
] as const;

export default function ClientDetail() {
  const params = useParams<{ id: string }>();
  const clientId = Number(params.id);
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const query = trpc.business.clients.get.useQuery({ id: clientId }, { enabled: Number.isFinite(clientId) });
  const [editing, setEditing] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState({ kind: "note", body: "", followUpOn: "" });
  const [draft, setDraft] = useState({ name: "", company: "", email: "", phone: "", location: "", type: "lead", source: "", notes: "" });

  const update = trpc.business.clients.update.useMutation({
    onSuccess: async () => {
      toast.success("Client updated");
      setEditing(false);
      await Promise.all([utils.business.clients.get.invalidate({ id: clientId }), utils.business.clients.list.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const addNote = trpc.business.clients.addNote.useMutation({
    onSuccess: async () => {
      toast.success("Note recorded");
      setNote({ kind: "note", body: "", followUpOn: "" });
      setNoteOpen(false);
      await utils.business.clients.get.invalidate({ id: clientId });
    },
    onError: error => toast.error(error.message),
  });
  const completeFollowUp = trpc.business.clients.completeFollowUp.useMutation({
    onSuccess: async () => {
      toast.success("Follow-up completed");
      await utils.business.clients.get.invalidate({ id: clientId });
    },
  });

  if (query.isLoading) return <Loading label="Loading client profile" />;
  if (query.error || !query.data) {
    return (
      <Empty
        icon={<Users size={18} />}
        title="Client not found"
        description={query.error?.message ?? "This client may have been removed."}
        action={<Button onClick={() => navigate("/clients")}>Back to clients</Button>}
      />
    );
  }

  const { client, notes, projects, transactions, documents, totals, canSeeFinance } = query.data;
  const openEdit = () => {
    setDraft({
      name: client.name,
      company: client.company ?? "",
      email: client.email ?? "",
      phone: client.phone ?? "",
      location: client.location ?? "",
      type: client.type,
      source: client.source ?? "",
      notes: client.notes ?? "",
    });
    setEditing(true);
  };

  return (
    <>
      <button className="bx-btn bx-btn-ghost bx-btn-sm" onClick={() => navigate("/clients")} style={{ marginBottom: 10 }}>
        <ArrowLeft size={14} /> All clients
      </button>

      <PageHeader
        eyebrow={`${client.code} · ${client.type.replace(/_/g, " ")}`}
        title={client.name}
        description={[client.company, client.location].filter(Boolean).join(" · ") || "No company recorded"}
        actions={
          <>
            <Button icon={<Pencil size={14} />} onClick={openEdit}>Edit</Button>
            <Button icon={<MessageSquarePlus size={14} />} onClick={() => setNoteOpen(true)}>Add note</Button>
            <Button icon={<FolderKanban size={14} />} onClick={() => navigate(`/projects?new=1&client=${client.id}`)}>New project</Button>
            {canSeeFinance && <Button variant="primary" icon={<FileText size={14} />} onClick={() => navigate(`/documents?new=invoice&client=${client.id}`)}>Invoice</Button>}
          </>
        }
      />

      <div className="bx-grid bx-grid-4" style={{ marginBottom: 14 }}>
        <article className="bx-stat">
          <div className="bx-stat-label"><Users size={13} /> Status</div>
          <div style={{ marginTop: 10 }}><StatusBadge status={client.type} /></div>
          <div className="bx-stat-note">Added {shortDate(client.createdAt.toISOString().slice(0, 10))}</div>
        </article>
        <article className="bx-stat">
          <div className="bx-stat-label"><FolderKanban size={13} /> Projects</div>
          <div className="bx-stat-value">{projects.length}</div>
          <div className="bx-stat-note">{projects.filter(p => ["in_progress", "under_review"].includes(p.status)).length} in progress</div>
        </article>
        {canSeeFinance ? (
          <>
            <article className="bx-stat">
              <span className="bx-stat-accent green" />
              <div className="bx-stat-label"><Landmark size={13} /> Received</div>
              <div className="bx-stat-value">{money(totals.receivedMinor)}</div>
              <div className="bx-stat-note">Payments recorded against this client</div>
            </article>
            <article className="bx-stat">
              <span className="bx-stat-accent amber" />
              <div className="bx-stat-label"><FileText size={13} /> Outstanding</div>
              <div className="bx-stat-value">{money(totals.outstandingMinor)}</div>
              <div className="bx-stat-note">{documents.filter(d => d.type === "invoice" && d.balanceMinor > 0).length} open invoice(s)</div>
            </article>
          </>
        ) : (
          <>
            <article className="bx-stat"><div className="bx-stat-label"><FileText size={13} /> Documents</div><div className="bx-stat-value">{documents.length}</div></article>
            <article className="bx-stat"><div className="bx-stat-label"><CalendarClock size={13} /> Follow-ups</div><div className="bx-stat-value">{notes.filter(n => n.followUpOn && !n.followUpDone).length}</div></article>
          </>
        )}
      </div>

      <div className="bx-grid bx-grid-2">
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Projects" subtitle={`${projects.length} linked to this client`} flush>
            {projects.length === 0 ? (
              <Empty icon={<FolderKanban size={18} />} title="No projects yet" description="Create a project to link delivery work to this client." action={<Button variant="primary" onClick={() => navigate(`/projects?new=1&client=${client.id}`)}>New project</Button>} />
            ) : (
              <div className="bx-table-wrap">
                <table className="bx-table">
                  <thead><tr><th>Project</th><th>Status</th><th>Deadline</th><th className="right">Budget</th></tr></thead>
                  <tbody>
                    {projects.map(project => (
                      <tr key={project.id} className="clickable" onClick={() => navigate(`/projects/${project.id}`)}>
                        <td><div className="bx-row-title"><b>{project.name}</b><small>{project.code}</small></div></td>
                        <td><StatusBadge status={project.status} /></td>
                        <td className="num">{shortDate(project.deadline)}</td>
                        <td className="right num">{canSeeFinance ? money(project.budgetMinor) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {canSeeFinance && (
            <Card title="Transaction history" subtitle="Income and expenses linked to this client" flush>
              {transactions.length === 0 ? (
                <Empty icon={<Landmark size={18} />} title="No transactions" description="Payments and expenses linked to this client appear here." />
              ) : (
                <div className="bx-table-wrap">
                  <table className="bx-table">
                    <thead><tr><th>Date</th><th>Description</th><th>Type</th><th className="right">Amount</th></tr></thead>
                    <tbody>
                      {transactions.map(tx => (
                        <tr key={tx.id}>
                          <td className="num">{shortDate(tx.occurredOn)}</td>
                          <td>{tx.description || tx.category || "—"}</td>
                          <td><StatusBadge status={tx.status} label={tx.kind === "income" ? "Income" : "Expense"} /></td>
                          <td className="right num" style={{ color: tx.kind === "income" ? "var(--bx-green)" : "var(--bx-red)" }}>
                            {tx.kind === "income" ? "+" : "−"}{money(tx.amountMinor)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

          {canSeeFinance && (
            <Card title="Documents" subtitle="Invoices, quotations and receipts" flush>
              {documents.length === 0 ? (
                <Empty icon={<FileText size={18} />} title="No documents" description="Generate an invoice or quotation for this client." action={<Button variant="primary" onClick={() => navigate(`/documents?new=invoice&client=${client.id}`)}>Create invoice</Button>} />
              ) : (
                <div className="bx-table-wrap">
                  <table className="bx-table">
                    <thead><tr><th>Number</th><th>Type</th><th>Status</th><th className="right">Total</th><th className="right">Balance</th></tr></thead>
                    <tbody>
                      {documents.map(doc => (
                        <tr key={doc.id} className="clickable" onClick={() => navigate(`/documents?doc=${doc.id}`)}>
                          <td className="strong">{doc.number}</td>
                          <td style={{ textTransform: "capitalize" }}>{doc.type}</td>
                          <td><StatusBadge status={doc.status} /></td>
                          <td className="right num">{money(doc.totalMinor)}</td>
                          <td className="right num">{money(doc.balanceMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card
            title="Relationship notes"
            subtitle="Calls, meetings and follow-ups"
            actions={<Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setNoteOpen(true)}>Add</Button>}
          >
            {notes.length === 0 ? (
              <Empty icon={<MessageSquarePlus size={18} />} title="No notes yet" description="Record communication history so the whole team has context." />
            ) : (
              <ul className="bx-timeline">
                {notes.map(item => (
                  <li key={item.id}>
                    <b>{NOTE_KINDS.find(kind => kind.value === item.kind)?.label ?? item.kind}</b>
                    <small>{relativeStamp(item.createdAt)}</small>
                    <p>{item.body}</p>
                    {item.followUpOn && (
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                        <span className="bx-badge bx-badge-amber">Follow up {shortDate(item.followUpOn)}</span>
                        {item.followUpDone ? (
                          <span className="bx-muted" style={{ display: "inline-flex", gap: 4, alignItems: "center", fontSize: 11 }}><CheckCircle2 size={12} /> Completed</span>
                        ) : (
                          <Button size="sm" variant="ghost" onClick={() => completeFollowUp.mutate({ noteId: item.id })}>Mark done</Button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Client details">
            <dl className="bx-kv">
              <dt>Client ID</dt><dd>{client.code}</dd>
              <dt>Email</dt><dd>{client.email || "—"}</dd>
              <dt>Phone</dt><dd>{client.phone || "—"}</dd>
              <dt>Location</dt><dd>{client.location || "—"}</dd>
              <dt>Source</dt><dd>{client.source || "—"}</dd>
              <dt>Added</dt><dd>{shortDate(client.createdAt.toISOString().slice(0, 10))}</dd>
            </dl>
            {client.notes && <p className="bx-muted" style={{ marginTop: 10 }}>{client.notes}</p>}
          </Card>
        </div>
      </div>

      {editing && (
        <Modal
          title="Edit client"
          onClose={() => setEditing(false)}
          footer={
            <>
              <Button onClick={() => setEditing(false)}>Cancel</Button>
              <Button
                variant="primary"
                loading={update.isPending}
                disabled={!draft.name.trim()}
                onClick={() => update.mutate({
                  id: client.id,
                  name: draft.name.trim(),
                  company: draft.company || null,
                  email: draft.email || null,
                  phone: draft.phone || null,
                  location: draft.location || null,
                  type: draft.type as (typeof CLIENT_TYPES)[number]["value"],
                  source: draft.source || null,
                  notes: draft.notes || null,
                })}
              >
                Save changes
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Full name *" className="full"><Input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="Company"><Input value={draft.company} onChange={event => setDraft({ ...draft, company: event.target.value })} /></Field>
            <Field label="Category">
              <Select value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value })}>
                {CLIENT_TYPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Email"><Input value={draft.email} onChange={event => setDraft({ ...draft, email: event.target.value })} /></Field>
            <Field label="Phone"><Input value={draft.phone} onChange={event => setDraft({ ...draft, phone: event.target.value })} /></Field>
            <Field label="Location"><Input value={draft.location} onChange={event => setDraft({ ...draft, location: event.target.value })} /></Field>
            <Field label="Source"><Input value={draft.source} onChange={event => setDraft({ ...draft, source: event.target.value })} /></Field>
            <Field label="Notes" className="full"><Textarea value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {noteOpen && (
        <Modal
          title="Record communication"
          subtitle={`${client.name} · stays internal to the workspace`}
          onClose={() => setNoteOpen(false)}
          footer={
            <>
              <Button onClick={() => setNoteOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                loading={addNote.isPending}
                disabled={!note.body.trim()}
                onClick={() => addNote.mutate({
                  clientId: client.id,
                  kind: note.kind as "note",
                  body: note.body.trim(),
                  followUpOn: note.followUpOn || null,
                })}
              >
                Save note
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Type">
              <Select value={note.kind} onChange={event => setNote({ ...note, kind: event.target.value })}>
                {NOTE_KINDS.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
              </Select>
            </Field>
            <Field label="Follow-up date" hint="Optional reminder"><Input type="date" value={note.followUpOn} onChange={event => setNote({ ...note, followUpOn: event.target.value })} /></Field>
            <Field label="Details *" className="full"><Textarea value={note.body} onChange={event => setNote({ ...note, body: event.target.value })} placeholder="What was discussed, agreed next steps…" /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}

function relativeStamp(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
