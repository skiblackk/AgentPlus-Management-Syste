import { useEffect, useState } from "react";
import { ClipboardList, MessageSquare, Paperclip, Plus, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, Select, StatusBadge, Textarea } from "../ui";

const STATUSES = ["not_started", "in_progress", "under_review", "completed", "rejected"];
const PRIORITIES = ["low", "medium", "high", "urgent"];

export default function Tasks() {
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const team = trpc.business.team.list.useQuery();
  const departments = trpc.departments.list.useQuery();
  const constants = trpc.tasks.constants.useQuery();

  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [search, setSearch] = useState("");

  const list = trpc.tasks.list.useQuery({
    status: (statusFilter || undefined) as any,
    priority: (priorityFilter || undefined) as any,
    assignedUserId: assigneeFilter ? Number(assigneeFilter) : undefined,
    search: search || undefined,
  });

  const create = trpc.tasks.create.useMutation({ onSuccess: () => { void list.refetch(); } });
  const update = trpc.tasks.update.useMutation({ onSuccess: () => { void list.refetch(); void detail.refetch(); } });
  const remove = trpc.tasks.delete.useMutation({ onSuccess: () => { void list.refetch(); setDetailId(null); } });
  const addComment = trpc.tasks.addComment.useMutation({ onSuccess: () => void detail.refetch() });
  const deleteComment = trpc.tasks.deleteComment.useMutation({ onSuccess: () => void detail.refetch() });

  const [creating, setCreating] = useState(false);
  const [detailId, setDetailId] = useState<number | null>(null);
  const detail = trpc.tasks.get.useQuery({ id: detailId as number }, { enabled: detailId !== null });

  const [form, setForm] = useState<any>({ title: "", description: "", assignedUserId: "", departmentId: "", priority: "medium", status: "not_started", startDate: "", dueDate: "", completionNotes: "" });
  const resetForm = () => setForm({ title: "", description: "", assignedUserId: "", departmentId: "", priority: "medium", status: "not_started", startDate: "", dueDate: "", completionNotes: "" });

  const openCreate = () => { resetForm(); setCreating(true); };
  const submitCreate = async () => {
    if (!form.title.trim()) return;
    await create.mutateAsync({
      title: form.title.trim(),
      description: form.description || null,
      assignedUserId: form.assignedUserId ? Number(form.assignedUserId) : null,
      departmentId: form.departmentId ? Number(form.departmentId) : null,
      priority: form.priority,
      status: form.status,
      startDate: form.startDate || null,
      dueDate: form.dueDate || null,
      completionNotes: form.completionNotes || null,
    });
    setCreating(false);
    resetForm();
  };

  const canManage = session.data?.permissions?.tasks && (session.data.role === "owner" || session.data.role === "admin" || session.data.role === "project_manager");

  const rows = list.data ?? [];

  return (
    <div className="bx-page">
      <div className="bx-page-head">
        <div>
          <span className="bx-eyebrow">HR</span>
          <h1>Tasks</h1>
          <p>Assign, track and review work.</p>
        </div>
        <div className="bx-page-actions">
          {canManage && <Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>New task</Button>}
        </div>
      </div>

      <Card>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Input placeholder="Search tasks…" value={search} onChange={e => setSearch(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
          <Select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ width: 150 }}>
            <option value="">All statuses</option>
            {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
          </Select>
          <Select value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)} style={{ width: 130 }}>
            <option value="">All priorities</option>
            {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
          </Select>
          <Select value={assigneeFilter} onChange={e => setAssigneeFilter(e.target.value)} style={{ width: 180 }}>
            <option value="">All assignees</option>
            {(team.data ?? []).map((m: any) => <option key={m.userId ?? m.id} value={m.userId ?? m.id}>{m.name ?? m.email}</option>)}
          </Select>
        </div>
      </Card>

      {list.isLoading && <Loading label="Loading tasks" />}
      {!list.isLoading && rows.length === 0 && (
        <Empty icon={<ClipboardList size={18} />} title="No tasks found" description="Create a task to get started." />
      )}

      {rows.length > 0 && (
        <Card flush>
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Title</th><th>Assignee</th><th>Priority</th><th>Status</th><th>Due</th><th style={{ width: 90 }}>Actions</th></tr></thead>
              <tbody>
                {rows.map((t: any) => (
                  <tr key={t.id} style={{ cursor: "pointer" }} onClick={() => setDetailId(t.id)}>
                    <td><b>{t.title}</b></td>
                    <td>{t.assigneeName ?? "Unassigned"}</td>
                    <td><StatusBadge status={t.priority} /></td>
                    <td><StatusBadge status={t.status} /></td>
                    <td>{t.dueDate ?? "—"}</td>
                    <td onClick={e => e.stopPropagation()}>
                      {canManage && <Button size="sm" variant="danger" icon={<Trash2 size={12} />} onClick={() => { if (confirm("Delete task?")) void remove.mutateAsync({ id: t.id }); }}>Delete</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {creating && (
        <Modal title="New task" onClose={() => { setCreating(false); resetForm(); }} wide footer={<><Button onClick={() => { setCreating(false); resetForm(); }}>Cancel</Button><Button variant="primary" loading={create.isPending} onClick={() => void submitCreate()}>Create</Button></>}>
          <Field label="Title"><Input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label="Description"><Textarea value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} rows={3} /></Field>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Field label="Assignee">
              <Select value={form.assignedUserId} onChange={e => setForm({ ...form, assignedUserId: e.target.value })}>
                <option value="">Unassigned</option>
                {(team.data ?? []).map((m: any) => <option key={m.userId ?? m.id} value={m.userId ?? m.id}>{m.name ?? m.email}</option>)}
              </Select>
            </Field>
            <Field label="Department">
              <Select value={form.departmentId} onChange={e => setForm({ ...form, departmentId: e.target.value })}>
                <option value="">None</option>
                {(departments.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </Select>
            </Field>
            <Field label="Priority">
              <Select value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })}>
                {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
              </Select>
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={e => setForm({ ...form, status: e.target.value })}>
                {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
              </Select>
            </Field>
            <Field label="Start date"><Input type="date" value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} /></Field>
            <Field label="Due date"><Input type="date" value={form.dueDate} onChange={e => setForm({ ...form, dueDate: e.target.value })} /></Field>
          </div>
          <Field label="Completion notes"><Textarea value={form.completionNotes} onChange={e => setForm({ ...form, completionNotes: e.target.value })} rows={2} /></Field>
        </Modal>
      )}

      {detailId !== null && (
        <TaskDetailModal
          id={detailId}
          detail={detail.data}
          loading={detail.isLoading}
          onClose={() => setDetailId(null)}
          team={team.data ?? []}
          canManage={!!canManage}
          onUpdate={(patch) => update.mutate({ id: detailId, ...patch })}
          onAddComment={(body) => void addComment.mutateAsync({ taskId: detailId as number, body })}
          onDeleteComment={(id) => void deleteComment.mutateAsync({ id })}
        />
      )}
    </div>
  );
}

function TaskDetailModal({ id, detail, loading, onClose, team, canManage, onUpdate, onAddComment, onDeleteComment }: { id: number; detail: any; loading: boolean; onClose: () => void; team: any[]; canManage: boolean; onUpdate: (patch: any) => void; onAddComment: (body: string) => void; onDeleteComment: (id: number) => void; }) {
  const [comment, setComment] = useState("");
  const [status, setStatus] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (detail) {
      setStatus(detail.status ?? "");
      setNotes(detail.completionNotes ?? "");
    }
  }, [detail?.id]);

  const submitStatus = () => { onUpdate({ status: status || undefined, completionNotes: notes }); };

  return (
    <Modal title={detail?.title ?? "Task"} onClose={onClose} wide footer={<Button onClick={onClose}>Close</Button>}>
      {loading && <Loading label="Loading task" />}
      {detail && (
        <div>
          <p className="bx-muted">{detail.description || "No description."}</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
            <StatusBadge status={detail.priority} />
            <StatusBadge status={detail.status} />
            {detail.dueDate && <Badge tone="slate">Due {detail.dueDate}</Badge>}
            {detail.assigneeName && <Badge tone="blue">{detail.assigneeName}</Badge>}
          </div>

          <Field label="Status">
            <Select value={status || detail.status} onChange={e => setStatus(e.target.value)}>
              {STATUSES.map(s => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
            </Select>
          </Field>
          <Field label="Completion notes">
            <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={3} />
          </Field>
          <Button variant="primary" onClick={submitStatus}>Update</Button>

          <h3 style={{ marginTop: 16 }}>Comments</h3>
          <div style={{ display: "flex", gap: 8, margin: "8px 0" }}>
            <Input placeholder="Add a comment…" value={comment} onChange={e => setComment(e.target.value)} style={{ flex: 1 }} />
            <Button variant="primary" onClick={() => { if (comment.trim()) { void onAddComment(comment.trim()); setComment(""); } }}>Post</Button>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {(detail.comments ?? []).map((c: any) => (
              <div key={c.id} className="bx-card" style={{ padding: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <b style={{ fontSize: 12 }}>{c.authorName}</b>
                  <small className="bx-muted">{new Date(c.createdAt).toLocaleString()}</small>
                </div>
                <p style={{ margin: "4px 0 0" }}>{c.body}</p>
                <Button size="sm" variant="ghost" onClick={() => void onDeleteComment(c.id)} style={{ marginTop: 4 }}>Delete</Button>
              </div>
            ))}
            {(detail.comments ?? []).length === 0 && <p className="bx-muted">No comments yet.</p>}
          </div>

          <h3 style={{ marginTop: 16 }}>Attachments</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {(detail.attachments ?? []).map((a: any) => (
              <div key={a.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>{a.fileName} <small className="bx-muted">{a.sizeBytes ? `${Math.round(a.sizeBytes / 1024)} KB` : ""}</small></span>
              </div>
            ))}
            {(detail.attachments ?? []).length === 0 && <p className="bx-muted">No attachments.</p>}
          </div>
        </div>
      )}
    </Modal>
  );
}