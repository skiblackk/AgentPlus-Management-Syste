import { useState } from "react";
import { useLocation, useParams } from "wouter";
import { ArrowLeft, CalendarClock, Check, FileText, FolderKanban, Landmark, Pencil, Plus, Trash2, UserPlus, Users, Wallet } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { PROJECT_STATUSES, money, projectStatusMeta, shortDate } from "../format";
import { Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Progress, Select, StatusBadge, Textarea } from "../ui";

export default function ProjectDetail() {
  const params = useParams<{ id: string }>();
  const projectId = Number(params.id);
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const query = trpc.business.projects.get.useQuery({ id: projectId }, { enabled: Number.isFinite(projectId) });
  const session = trpc.business.session.useQuery();
  const canManageTeam = session.data?.permissions.team ?? false;
  const team = trpc.business.team.list.useQuery(undefined, { enabled: canManageTeam });

  const [editing, setEditing] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [draft, setDraft] = useState({
    name: "",
    budget: "",
    paid: "",
    startDate: "",
    deadline: "",
    status: "lead",
    progress: 0,
    description: "",
    notes: "",
    serviceCategory: "",
  });

  const invalidate = async () => {
    await Promise.all([
      utils.business.projects.get.invalidate({ id: projectId }),
      utils.business.projects.list.invalidate(),
      utils.business.dashboard.invalidate(),
      utils.business.documents.list.invalidate(),
      utils.business.documents.get.invalidate(),
      utils.business.transactions.summary.invalidate(),
    ]);
  };

  const update = trpc.business.projects.update.useMutation({
    onSuccess: async () => { toast.success("Project updated"); setEditing(false); await invalidate(); },
    onError: error => toast.error(error.message),
  });
  const setPaid = trpc.business.projects.setPaid.useMutation({
    onError: error => toast.error(error.message),
  });
  const assign = trpc.business.projects.assign.useMutation({
    onSuccess: async () => { toast.success("Team member assigned"); setAssigning(false); setAssignee(""); await invalidate(); },
    onError: error => toast.error(error.message),
  });
  const unassign = trpc.business.projects.unassign.useMutation({
    onSuccess: async () => { toast.success("Assignment removed"); await invalidate(); },
    onError: error => toast.error(error.message),
  });

  const [todoTitle, setTodoTitle] = useState("");
  const todos = trpc.business.projectTodos.list.useQuery({ projectId }, { enabled: Number.isFinite(projectId) });
  const createTodo = trpc.business.projectTodos.create.useMutation({
    onSuccess: async () => { setTodoTitle(""); await utils.business.projects.get.invalidate({ id: projectId }); await utils.business.projects.list.invalidate(); await todos.refetch(); },
    onError: error => toast.error(error.message),
  });
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const importTodos = trpc.business.projectTodos.import.useMutation({
    onSuccess: async result => {
      setPasteText("");
      setPasteOpen(false);
      toast.success(`${result.created} to-do${result.created === 1 ? "" : "s"} added`);
      await utils.business.projects.get.invalidate({ id: projectId });
      await utils.business.projects.list.invalidate();
      await todos.refetch();
    },
    onError: error => toast.error(error.message),
  });
  const toggleTodo = trpc.business.projectTodos.toggle.useMutation({
    onSuccess: async () => { await utils.business.projects.get.invalidate({ id: projectId }); await utils.business.projects.list.invalidate(); await todos.refetch(); },
    onError: error => toast.error(error.message),
  });
  const deleteTodo = trpc.business.projectTodos.delete.useMutation({
    onSuccess: async () => { await utils.business.projects.get.invalidate({ id: projectId }); await utils.business.projects.list.invalidate(); await todos.refetch(); },
    onError: error => toast.error(error.message),
  });

  if (query.isLoading) return <Loading label="Loading project" />;
  if (query.error || !query.data) {
    return (
      <Empty
        icon={<FolderKanban size={18} />}
        title="Project not found"
        description={query.error?.message ?? "This project may have been removed."}
        action={<Button onClick={() => navigate("/projects")}>Back to projects</Button>}
      />
    );
  }

  const { project, client, members, transactions, documents, totals } = query.data;
  const canSeeFinance = session.data?.permissions.finance ?? false;
  const meta = projectStatusMeta(project.status);
  const overdue = Boolean(project.deadline && String(project.deadline) < new Date().toISOString().slice(0, 10) && !["completed", "delivered", "cancelled"].includes(project.status));

  const openEdit = () => {
    setDraft({
      name: project.name,
      budget: (project.budgetMinor / 100).toFixed(2),
      paid: (totals.receivedMinor / 100).toFixed(2),
      startDate: project.startDate ?? "",
      deadline: project.deadline ?? "",
      status: project.status,
      progress: project.progress,
      description: project.description ?? "",
      notes: project.notes ?? "",
      serviceCategory: project.serviceCategory ?? "",
    });
    setEditing(true);
  };

  const saveEdit = async () => {
    const paidMinor = Math.round(Number(draft.paid || 0) * 100);
    try {
      await update.mutateAsync({
        id: project.id,
        name: draft.name.trim(),
        budgetMinor: Math.round(Number(draft.budget || 0) * 100),
        startDate: draft.startDate || null,
        deadline: draft.deadline || null,
        status: draft.status as "lead",
        ...((todos.data ?? []).length === 0 ? { progress: Math.max(0, Math.min(100, Math.round(Number(draft.progress) || 0))) } : {}),
        description: draft.description || null,
        notes: draft.notes || null,
        serviceCategory: draft.serviceCategory || null,
      });
      if (canSeeFinance && paidMinor !== totals.receivedMinor) {
        const result = await setPaid.mutateAsync({ id: project.id, paidMinor });
        toast.success(
          result.invoicesUpdated > 0
            ? `Project saved · ${result.invoicesUpdated} invoice${result.invoicesUpdated === 1 ? "" : "s"} updated`
            : "Project saved"
        );
      }
    } catch {
      // Mutation errors surface through their own toast.
    }
  };

  const availableMembers = (team.data ?? []).filter(member => !members.some(existing => existing.userId === member.userId));

  return (
    <>
      <button className="bx-btn bx-btn-ghost bx-btn-sm" onClick={() => navigate("/projects")} style={{ marginBottom: 10 }}>
        <ArrowLeft size={14} /> All projects
      </button>

      <PageHeader
        eyebrow={`${project.code} · ${client?.name ?? "Client"}`}
        title={project.name}
        description={meta.label + (project.serviceCategory ? ` · ${project.serviceCategory}` : "")}
        actions={
          <>
            <Button icon={<Pencil size={14} />} onClick={openEdit}>Edit</Button>
            {canSeeFinance && (
              <Button icon={<Landmark size={14} />} onClick={() => navigate(`/finance?new=income&project=${project.id}&client=${project.clientId}`)}>Record payment</Button>
            )}
            {canSeeFinance && (
              <Button variant="primary" icon={<FileText size={14} />} onClick={() => navigate(`/documents?new=invoice&project=${project.id}&client=${project.clientId}`)}>New invoice</Button>
            )}
          </>
        }
      />

      {overdue && <div className="bx-alert red" style={{ marginBottom: 14 }}><CalendarClock size={15} /> This project is past its deadline of {shortDate(project.deadline)}.</div>}

      <div className="bx-grid bx-grid-4" style={{ marginBottom: 14 }}>
        <article className="bx-stat">
          <div className="bx-stat-label"><Wallet size={13} /> Agreed budget</div>
          <div className="bx-stat-value">{canSeeFinance ? money(project.budgetMinor) : "—"}</div>
          <div className="bx-stat-note">{project.budgetMinor > 0 ? "Fixed project value" : "No budget set"}</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent green" />
          <div className="bx-stat-label"><Landmark size={13} /> Received</div>
          <div className="bx-stat-value">{canSeeFinance ? money(totals.receivedMinor) : "—"}</div>
          <div className="bx-stat-note">{canSeeFinance && project.budgetMinor > 0 ? `${Math.min(100, Math.round((totals.receivedMinor / project.budgetMinor) * 100))}% collected` : "Payments linked to this project"}</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent amber" />
          <div className="bx-stat-label"><FileText size={13} /> Outstanding</div>
          <div className="bx-stat-value">{canSeeFinance ? money(totals.outstandingMinor) : "—"}</div>
          <div className="bx-stat-note">Budget less payments received</div>
        </article>
        <article className="bx-stat">
          <div className="bx-stat-label"><FolderKanban size={13} /> Delivery</div>
          <div className="bx-stat-value">{project.progress}%</div>
          <div className="bx-stat-note">{project.deadline ? `Due ${shortDate(project.deadline)}` : "No deadline set"}</div>
        </article>
      </div>

      <div className="bx-grid bx-grid-3">
        <div className="bx-span-2" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Scope" subtitle="What AgentPlus agreed to deliver">
            {project.description ? <p style={{ fontSize: 12.5, lineHeight: 1.7 }}>{project.description}</p> : <p className="bx-muted">No description recorded.</p>}
            {project.notes && (
              <>
                <div className="bx-divider" />
                <div className="bx-label">Internal notes</div>
                <p className="bx-muted" style={{ fontSize: 12 }}>{project.notes}</p>
              </>
            )}
            <div className="bx-divider" />
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <Progress value={project.progress} />
              <b style={{ fontSize: 12 }}>{project.progress}%</b>
            </div>
          </Card>

          <Card title="To-dos" subtitle="Tick items off to set the delivery percent" actions={<span className="bx-muted" style={{ fontSize: 11 }}>{(todos.data ?? []).filter(t => t.done).length}/{(todos.data ?? []).length} done</span>}>
            <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
              <Input
                value={todoTitle}
                onChange={event => setTodoTitle(event.target.value)}
                placeholder="Add a to-do…"
                onKeyDown={event => {
                  if (event.key === "Enter" && todoTitle.trim()) {
                    event.preventDefault();
                    createTodo.mutate({ projectId, title: todoTitle.trim() });
                  }
                }}
              />
              <Button
                variant="primary"
                icon={<Plus size={14} />}
                disabled={!todoTitle.trim() || createTodo.isPending}
                loading={createTodo.isPending}
                onClick={() => { if (todoTitle.trim()) createTodo.mutate({ projectId, title: todoTitle.trim() }); }}
              >
                Add
              </Button>
              <Button
                variant="outline"
                onClick={() => setPasteOpen(open => !open)}
                title="Paste a list or a paragraph and split it into to-dos"
              >
                Paste list
              </Button>
            </div>
            {pasteOpen && (
              <div style={{ marginBottom: 10 }}>
                <Textarea
                  value={pasteText}
                  onChange={event => setPasteText(event.target.value)}
                  placeholder={"Paste your to-do list or a paragraph, for example:\nCall the client. Finish the homepage design, then send the invoice."}
                  rows={4}
                  autoFocus
                />
                <div style={{ display: "flex", gap: 8, marginTop: 8, justifyContent: "flex-end" }}>
                  <Button variant="ghost" onClick={() => { setPasteOpen(false); setPasteText(""); }} disabled={importTodos.isPending}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => { if (pasteText.trim()) importTodos.mutate({ projectId, text: pasteText.trim() }); }}
                    disabled={!pasteText.trim() || importTodos.isPending}
                    loading={importTodos.isPending}
                  >
                    Add all
                  </Button>
                </div>
              </div>
            )}
            {(todos.data ?? []).length === 0 ? (
              <p className="bx-muted" style={{ fontSize: 12 }}>No to-dos yet. Add the first step and tick it when done.</p>
            ) : (
              <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                {(todos.data ?? []).map(todo => (
                  <li key={todo.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 6, border: "1px solid var(--bx-border, #e5e7eb)" }}>
                    <button
                      type="button"
                      onClick={() => toggleTodo.mutate({ id: todo.id, done: !todo.done })}
                      aria-label={todo.done ? "Mark not done" : "Mark done"}
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 4,
                        border: "1.5px solid var(--bx-border-strong, #9ca3af)",
                        background: todo.done ? "var(--bx-green, #16a34a)" : "transparent",
                        color: "#fff",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      {todo.done && <Check size={12} />}
                    </button>
                    <span style={{ flex: 1, fontSize: 12.5, textDecoration: todo.done ? "line-through" : "none", color: todo.done ? "var(--bx-muted, #6b7280)" : "inherit" }}>
                      {todo.title}
                    </span>
                    <button
                      type="button"
                      onClick={() => deleteTodo.mutate({ id: todo.id })}
                      aria-label="Delete to-do"
                      style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--bx-faint, #9ca3af)", padding: 2 }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {canSeeFinance && (
            <>
              <Card title="Project cash flow" subtitle={`${transactions.length} transaction(s) linked`} flush>
                {transactions.length === 0 ? (
                  <Empty icon={<Landmark size={18} />} title="No transactions yet" description="Record a payment against this project to track collection." action={<Button variant="primary" onClick={() => navigate(`/finance?new=income&project=${project.id}&client=${project.clientId}`)}>Record payment</Button>} />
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

              <Card title="Documents" subtitle="Invoices, quotations and receipts for this project" flush>
                {documents.length === 0 ? (
                  <Empty icon={<FileText size={18} />} title="No documents" description="Generate an invoice from this project's budget and client." />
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
            </>
          )}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Status" subtitle="Move the project through delivery">
            <Select
              value={project.status}
              onChange={event => update.mutate({ id: project.id, status: event.target.value as "lead" })}
              disabled={update.isPending}
            >
              {PROJECT_STATUSES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </Select>
            <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 8 }}>
              <StatusBadge status={project.status} label={meta.label} />
              <span className="bx-muted" style={{ fontSize: 11 }}>{meta.hint}</span>
            </div>
          </Card>

          <Card title="Team" subtitle="Assigned to this engagement" actions={canManageTeam ? <Button size="sm" icon={<UserPlus size={13} />} onClick={() => setAssigning(true)}>Assign</Button> : undefined}>
            {members.length === 0 ? (
              <p className="bx-muted">No team members assigned yet.</p>
            ) : (
              <ul className="bx-member-list">
                {members.map(member => (
                  <li key={member.id}>
                    <span className="bx-avatar sm">{initialsFor(member.name)}</span>
                    <div><b>{member.name ?? "Member"}</b><small>{member.role}</small></div>
                    {canManageTeam && (
                      <button className="bx-icon-btn" aria-label="Remove assignment" onClick={() => unassign.mutate({ projectId: project.id, userId: member.userId })}>×</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Details">
            <dl className="bx-kv">
              <dt>Project ID</dt><dd>{project.code}</dd>
              <dt>Client</dt><dd>{client ? <a className="bx-link" onClick={() => navigate(`/clients/${client.id}`)}>{client.name}</a> : "—"}</dd>
              {canSeeFinance && <><dt>Spent</dt><dd>{money(totals.spentMinor)}</dd><dt>Margin</dt><dd>{money(totals.marginMinor)}</dd></>}
              <dt>Start</dt><dd>{shortDate(project.startDate)}</dd>
              <dt>Deadline</dt><dd style={{ color: overdue ? "var(--bx-red)" : undefined }}>{shortDate(project.deadline)}</dd>
              <dt>Created</dt><dd>{shortDate(project.createdAt.toISOString().slice(0, 10))}</dd>
            </dl>
          </Card>
        </div>
      </div>

      {editing && (
        <Modal
          title="Edit project"
          onClose={() => setEditing(false)}
          wide
          footer={
            <>
              <Button onClick={() => setEditing(false)}>Cancel</Button>
              <Button
                variant="primary"
                loading={update.isPending || setPaid.isPending}
                disabled={!draft.name.trim()}
                onClick={saveEdit}
              >
                Save changes
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Project name *" className="full"><Input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
            <Field label="Budget (USD)"><Input type="number" min="0" step="0.01" value={draft.budget} onChange={event => setDraft({ ...draft, budget: event.target.value })} /></Field>
            {canSeeFinance && (
              <Field label="Amount paid by client (USD)" hint="Saving updates this project's invoices: partial, paid, or open.">
                <Input type="number" min="0" step="0.01" value={draft.paid} onChange={event => setDraft({ ...draft, paid: event.target.value })} />
              </Field>
            )}
            <Field label="Service category"><Input value={draft.serviceCategory} onChange={event => setDraft({ ...draft, serviceCategory: event.target.value })} /></Field>
            <Field label="Start date"><Input type="date" value={draft.startDate} onChange={event => setDraft({ ...draft, startDate: event.target.value })} /></Field>
            <Field label="Deadline"><Input type="date" value={draft.deadline} onChange={event => setDraft({ ...draft, deadline: event.target.value })} /></Field>
            <Field label="Status">
              <Select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value })}>
                {PROJECT_STATUSES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Progress %" hint={(todos.data ?? []).length > 0 ? "Driven by to-dos while they exist" : undefined}><Input type="number" min="0" max="100" value={draft.progress} disabled={(todos.data ?? []).length > 0} onChange={event => setDraft({ ...draft, progress: Number(event.target.value) })} /></Field>
            <Field label="Description" className="full"><Textarea value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
            <Field label="Internal notes" className="full"><Textarea value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></Field>
          </div>
        </Modal>
      )}

      {assigning && (
        <Modal
          title="Assign team member"
          onClose={() => setAssigning(false)}
          footer={
            <>
              <Button onClick={() => setAssigning(false)}>Cancel</Button>
              <Button variant="primary" loading={assign.isPending} disabled={!assignee} onClick={() => assign.mutate({ projectId: project.id, userId: Number(assignee) })}>Assign</Button>
            </>
          }
        >
          {availableMembers.length === 0 ? (
            <p className="bx-muted">Everyone in the workspace is already assigned. Invite more people from Team.</p>
          ) : (
            <Field label="Team member">
              <Select value={assignee} onChange={event => setAssignee(event.target.value)}>
                <option value="">Select a member</option>
                {availableMembers.map(member => <option key={member.userId} value={member.userId}>{member.name ?? member.email}</option>)}
              </Select>
            </Field>
          )}
        </Modal>
      )}
    </>
  );
}

function initialsFor(name?: string | null): string {
  if (!name) return "?";
  return name.split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("");
}
