import { useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { CalendarClock, FolderKanban, LayoutGrid, List, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { PROJECT_STATUSES, money, projectStatusMeta, shortDate, todayIso, useNewFlag } from "../format";
import { Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Progress, Select, StatusBadge, Textarea, cls } from "../ui";

type ProjectRow = {
  id: number;
  code: string;
  name: string;
  clientId: number;
  clientName: string;
  status: string;
  budgetMinor: number;
  receivedMinor: number;
  outstandingMinor: number;
  progress: number;
  deadline: string | null;
  serviceCategory: string | null;
  overdue: boolean;
};

const emptyForm = {
  name: "",
  clientId: "",
  serviceId: "",
  serviceCategory: "",
  budget: "",
  startDate: todayIso(),
  deadline: "",
  status: "lead",
  description: "",
};

export default function Projects() {
  const [open, close] = useNewFlag();
  const search = useSearch();
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const presetClient = new URLSearchParams(search).get("client") ?? "";
  const [view, setView] = useState<"board" | "list">("board");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("");
  const [form, setForm] = useState({ ...emptyForm, clientId: presetClient });
  const [dragging, setDragging] = useState<number | null>(null);
  const [overColumn, setOverColumn] = useState<string | null>(null);

  const list = trpc.business.projects.list.useQuery({ q: term || undefined, status: status ? (status as "lead") : undefined });
  const clients = trpc.business.clients.list.useQuery({});
  const services = trpc.business.services.list.useQuery();

  const create = trpc.business.projects.create.useMutation({
    onSuccess: async (data) => {
      toast.success("Project created");
      setForm(emptyForm);
      close();
      await Promise.all([utils.business.projects.list.invalidate(), utils.business.dashboard.invalidate()]);
      navigate(`/projects/${data.id}`);
    },
    onError: error => toast.error(error.message),
  });
  const move = trpc.business.projects.update.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.business.projects.list.invalidate(), utils.business.dashboard.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const rows = (list.data ?? []) as unknown as ProjectRow[];
  const grouped = useMemo(() => {
    const map = new Map<string, ProjectRow[]>();
    for (const column of PROJECT_STATUSES) map.set(column.value, []);
    for (const row of rows) {
      if (!map.has(row.status)) map.set(row.status, []);
      map.get(row.status)!.push(row);
    }
    return map;
  }, [rows]);

  const openCreate = () => {
    setForm({ ...emptyForm, clientId: presetClient || (clients.data?.[0]?.id ? String(clients.data[0].id) : "") });
    navigate("/projects?new=1");
  };

  const submit = () => create.mutate({
    name: form.name.trim(),
    clientId: Number(form.clientId),
    serviceId: form.serviceId ? Number(form.serviceId) : null,
    budgetMinor: Math.round(Number(form.budget || 0) * 100),
    startDate: form.startDate || null,
    deadline: form.deadline || null,
    status: form.status as "lead",
    description: form.description || null,
    serviceCategory: form.serviceCategory || null,
    notes: null,
  });

  if (list.isLoading) return <Loading label="Loading projects" />;
  if (list.error) {
    return <Empty icon={<FolderKanban size={18} />} title="Projects unavailable" description={list.error.message} action={<Button onClick={() => void list.refetch()}>Try again</Button>} />;
  }

  return (
    <>
      <PageHeader
        eyebrow="Service delivery"
        title="Projects"
        description="Every engagement from first quotation through to delivery, with its financial position."
        actions={
          <>
            <div className="bx-tabs" style={{ border: 0, padding: 0 }}>
              <button className={cls("bx-tab", view === "board" && "active")} onClick={() => setView("board")}><LayoutGrid size={14} /> Board</button>
              <button className={cls("bx-tab", view === "list" && "active")} onClick={() => setView("list")}><List size={14} /> List</button>
            </div>
            <Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>New project</Button>
          </>
        }
      />

      <Card flush>
        <div className="bx-toolbar">
          <div className="bx-search">
            <Search size={14} />
            <Input placeholder="Search project or code…" value={term} onChange={event => setTerm(event.target.value)} />
          </div>
          <Select value={status} onChange={event => setStatus(event.target.value)} style={{ width: 190 }}>
            <option value="">All statuses</option>
            {PROJECT_STATUSES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          <div className="bx-toolbar-spacer" />
          <span className="bx-muted" style={{ fontSize: 11.5 }}>{rows.length} project{rows.length === 1 ? "" : "s"}</span>
        </div>

        {rows.length === 0 ? (
          <Empty
            icon={<FolderKanban size={18} />}
            title={term || status ? "No projects match these filters" : "No projects yet"}
            description={term || status ? "Clear the filters to see all delivery work." : "Create a project to track budget, deadlines and payments against a client."}
            action={<Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>New project</Button>}
          />
        ) : view === "board" ? (
          <div style={{ padding: "12px 14px 16px" }}>
            <div className="bx-board">
              {PROJECT_STATUSES.map(column => {
                const items = grouped.get(column.value) ?? [];
                return (
                  <div
                    key={column.value}
                    className={cls("bx-col", overColumn === column.value && "dragover")}
                    onDragOver={event => { event.preventDefault(); setOverColumn(column.value); }}
                    onDragLeave={() => setOverColumn(current => (current === column.value ? null : current))}
                    onDrop={event => {
                      event.preventDefault();
                      setOverColumn(null);
                      if (dragging === null) return;
                      const project = rows.find(row => row.id === dragging);
                      setDragging(null);
                      if (!project || project.status === column.value) return;
                      move.mutate({ id: project.id, status: column.value as "lead" });
                    }}
                  >
                    <div className="bx-col-head">
                      <StatusBadge status={column.value} label={column.label} />
                      <span>{items.length}</span>
                    </div>
                    <div className="bx-col-body">
                      {items.length === 0 && <p className="bx-muted" style={{ fontSize: 11, padding: "6px 2px" }}>Drop a project here</p>}
                      {items.map(project => (
                        <article
                          key={project.id}
                          className={cls("bx-kcard", dragging === project.id && "dragging")}
                          draggable
                          onDragStart={() => setDragging(project.id)}
                          onDragEnd={() => { setDragging(null); setOverColumn(null); }}
                          onClick={() => navigate(`/projects/${project.id}`)}
                        >
                          <div className="bx-kcard-top">
                            <span className="bx-kcard-code">{project.code}</span>
                            {project.overdue && <span className="bx-badge bx-badge-red">Overdue</span>}
                          </div>
                          <b>{project.name}</b>
                          <p>{project.clientName}</p>
                          <div className="bx-kcard-bar">
                            <Progress value={project.progress} />
                            <small>{project.progress}%</small>
                          </div>
                          <div className="bx-kcard-foot">
                            <span>{money(project.budgetMinor)}</span>
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              <CalendarClock size={11} /> {project.deadline ? shortDate(project.deadline) : "No date"}
                            </span>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr>
                  <th>Project</th><th>Client</th><th>Status</th><th className="right">Budget</th><th className="right">Received</th>
                  <th className="right">Outstanding</th><th>Deadline</th><th style={{ width: 120 }}>Progress</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(project => (
                  <tr key={project.id} className="clickable" onClick={() => navigate(`/projects/${project.id}`)}>
                    <td><div className="bx-row-title"><b>{project.name}</b><small>{project.code} · {project.serviceCategory ?? "No category"}</small></div></td>
                    <td>{project.clientName}</td>
                    <td><StatusBadge status={project.status} label={projectStatusMeta(project.status).label} /></td>
                    <td className="right num">{money(project.budgetMinor)}</td>
                    <td className="right num" style={{ color: "var(--bx-green)" }}>{money(project.receivedMinor)}</td>
                    <td className="right num" style={{ color: project.outstandingMinor > 0 ? "var(--bx-amber)" : undefined }}>{money(project.outstandingMinor)}</td>
                    <td className="num" style={{ color: project.overdue ? "var(--bx-red)" : undefined }}>{shortDate(project.deadline)}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <Progress value={project.progress} />
                        <small style={{ fontSize: 10.5, color: "var(--bx-faint)" }}>{project.progress}%</small>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {open && (
        <Modal
          title="New project"
          subtitle="Links delivery work to a client and tracks its budget."
          onClose={close}
          wide
          footer={
            <>
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" loading={create.isPending} disabled={!form.name.trim() || !form.clientId} onClick={submit}>Create project</Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Project name *" className="full"><Input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Acme AI support agent" /></Field>
            <Field label="Client *">
              <Select value={form.clientId} onChange={event => setForm({ ...form, clientId: event.target.value })}>
                <option value="">Select a client</option>
                {(clients.data ?? []).map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
              </Select>
            </Field>
            <Field label="Service">
              <Select
                value={form.serviceId}
                onChange={event => {
                  const service = (services.data ?? []).find(item => String(item.id) === event.target.value);
                  setForm({
                    ...form,
                    serviceId: event.target.value,
                    serviceCategory: service?.category ?? form.serviceCategory,
                    budget: service && service.priceMinor > 0 && !form.budget ? (service.priceMinor / 100).toFixed(2) : form.budget,
                  });
                }}
              >
                <option value="">Not linked</option>
                {(services.data ?? []).map(service => <option key={service.id} value={service.id}>{service.name}</option>)}
              </Select>
            </Field>
            <Field label="Agreed budget (USD)"><Input type="number" min="0" step="0.01" value={form.budget} onChange={event => setForm({ ...form, budget: event.target.value })} placeholder="0.00" /></Field>
            <Field label="Status">
              <Select value={form.status} onChange={event => setForm({ ...form, status: event.target.value })}>
                {PROJECT_STATUSES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Start date"><Input type="date" value={form.startDate} onChange={event => setForm({ ...form, startDate: event.target.value })} /></Field>
            <Field label="Deadline"><Input type="date" value={form.deadline} onChange={event => setForm({ ...form, deadline: event.target.value })} /></Field>
            <Field label="Scope / description" className="full"><Textarea value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="What is being delivered…" /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
