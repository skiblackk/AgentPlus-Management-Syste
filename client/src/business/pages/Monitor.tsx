import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Activity, AlertTriangle, CheckCircle2, Clock3, ExternalLink, Link2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { relativeTime } from "../format";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, Textarea, cls } from "../ui";

const ENVIRONMENTS = [
  { value: "production", label: "Production" },
  { value: "staging", label: "Staging" },
  { value: "preview", label: "Preview" },
] as const;

const emptyForm = { name: "", url: "", description: "", environment: "production", repo: "" };

const STATUS_META = {
  up: { label: "Operational", tone: "green" as const },
  down: { label: "Unreachable", tone: "red" as const },
  unknown: { label: "Not checked yet", tone: "slate" as const },
  paused: { label: "Paused", tone: "amber" as const },
};

const SEVERITY_TONE: Record<string, "red" | "amber" | "blue" | "violet" | "slate"> = {
  critical: "red",
  high: "amber",
  medium: "blue",
  low: "slate",
  warning: "amber",
  info: "slate",
};

const toneFor = (severity: string) => SEVERITY_TONE[severity.toLowerCase()] ?? "slate";

/** The BKM bridge: one read that proves the partner link answers with a valid key. */
function BridgePanel() {
  const bridge = trpc.bkm.bridge.useQuery();
  const state = bridge.data;
  const host = (state?.baseUrl ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");

  return (
    <Card
      title={
        <span className="bx-bridge-title">
          <Link2 size={14} /> BKM bridge
          {state &&
            (state.reachable ? <Badge tone="green">Connected</Badge> : <Badge tone={state.configured ? "red" : "amber"}>{state.configured ? "No answer" : "No key"}</Badge>)}
        </span>
      }
      subtitle={host ? `Partner link to ${host} — AgentPlus reads BKM's ranked problems with a bridge key.` : "Partner link to BKM — AgentPlus reads BKM's ranked problems with a bridge key."}
      actions={
        <Button icon={<RefreshCw size={14} className={bridge.isFetching ? "bx-spin" : ""} />} loading={bridge.isFetching} onClick={() => void bridge.refetch()}>
          Test link
        </Button>
      }
    >
      {bridge.isLoading ? (
        <Loading label="Asking BKM what needs attention" />
      ) : bridge.error ? (
        <p className="bx-muted" style={{ fontSize: 12 }}>{bridge.error.message}</p>
      ) : state && state.reachable ? (
        <>
          <div className="bx-bridge-meta">
            <span className="bx-mon-state up"><i /> Key accepted</span>
            <span className="bx-muted" style={{ fontSize: 11.5 }}>
              {state.summary.reports} report{state.summary.reports === 1 ? "" : "s"} in the last {state.summary.windowDays} days
              {state.summary.lastReportAt ? ` · last ${relativeTime(state.summary.lastReportAt)}` : ""}
            </span>
          </div>
          {Object.keys(state.summary.counts).length > 0 && (
            <div className="bx-bridge-counts">
              {Object.entries(state.summary.counts).map(([severity, count]) => (
                <Badge key={severity} tone={toneFor(severity)}>{count} {severity}</Badge>
              ))}
            </div>
          )}
          {state.summary.tackleFirst.length > 0 ? (
            <ul className="bx-bridge-issues">
              {state.summary.tackleFirst.slice(0, 5).map((issue, index) => (
                <li key={`${issue.title}-${index}`} className="bx-bridge-issue">
                  <Badge tone={toneFor(issue.severity)}>{issue.severity}</Badge>
                  <b>{issue.title}</b>
                  <span className="bx-bridge-note">
                    {issue.occurrences}× {issue.area ? `· ${issue.area}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="bx-muted" style={{ fontSize: 12 }}>BKM reports nothing to fix in this window.</p>
          )}
        </>
      ) : (
        <p className="bx-muted" style={{ fontSize: 12 }}>
          {state ? state.message : "The bridge did not report its state."}
        </p>
      )}
    </Card>
  );
}

export default function Monitor() {
  const utils = trpc.useUtils();
  const overview = trpc.monitor.overview.useQuery();
  const session = trpc.business.session.useQuery();
  const canManage = Boolean(session.data?.permissions.team);

  const [form, setForm] = useState({ ...emptyForm });
  const [editing, setEditing] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const refresh = async () => {
    await utils.monitor.overview.invalidate();
  };

  const check = trpc.monitor.check.useMutation({
    onSuccess: refresh,
    onError: error => toast.error(error.message),
  });
  const create = trpc.monitor.create.useMutation({
    onSuccess: async () => {
      toast.success("Project added to the monitor");
      setFormOpen(false);
      setForm({ ...emptyForm });
      await refresh();
    },
    onError: error => toast.error(error.message),
  });
  const update = trpc.monitor.update.useMutation({
    onSuccess: async () => {
      toast.success("Project updated");
      setFormOpen(false);
      setEditing(null);
      setForm({ ...emptyForm });
      await refresh();
    },
    onError: error => toast.error(error.message),
  });
  const remove = trpc.monitor.remove.useMutation({
    onSuccess: async () => {
      toast.success("Project removed from the monitor");
      await refresh();
    },
    onError: error => toast.error(error.message),
  });

  // Probe once when the page opens, then only when the person asks for it.
  const probed = useRef(false);
  useEffect(() => {
    const data = overview.data;
    if (!data || probed.current || data.monitors.length === 0) return;
    probed.current = true;
    // A check from the last five minutes is still current. Probing again on every visit
    // cost one request and one write per site for a page that had just been read.
    const newest = data.monitors.reduce((latest, monitor) => {
      const at = monitor.summary.lastCheckedAt ? Date.parse(monitor.summary.lastCheckedAt) : 0;
      return Math.max(latest, Number.isFinite(at) ? at : 0);
    }, 0);
    if (newest > 0 && Date.now() - newest < 5 * 60_000) return;
    check.mutate({});
  }, [overview.data]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...emptyForm });
    setFormOpen(true);
  };

  const openEdit = (monitor: NonNullable<typeof overview.data>["monitors"][number]) => {
    setEditing(monitor.id);
    setForm({
      name: monitor.name,
      url: monitor.url,
      description: monitor.description,
      environment: monitor.environment,
      repo: monitor.repo ?? "",
    });
    setFormOpen(true);
  };

  const submit = () => {
    const payload = {
      name: form.name.trim(),
      url: form.url.trim(),
      description: form.description.trim(),
      environment: form.environment as "production",
      repo: form.repo.trim() || null,
    };
    if (editing) update.mutate({ id: editing, ...payload });
    else create.mutate(payload);
  };

  if (overview.isLoading && !overview.data) return <Loading label="Loading the project monitor" />;
  if (overview.error) {
    return (
      <Empty
        icon={<Activity size={18} />}
        title="Project monitor unavailable"
        description={overview.error.message}
        action={<Button onClick={() => void overview.refetch()}>Try again</Button>}
      />
    );
  }

  // This build is talking to a database the monitor migration has not reached yet.
  if (overview.data?.setupRequired) {
    return (
      <Empty
        icon={<AlertTriangle size={18} />}
        title="Project monitor is not set up on this database yet"
        description="The monitor tables have not been created here, so there is nothing to show. Run the project monitor migration (drizzle/0011_project_monitor.sql) against this database, then reload."
        action={<Button onClick={() => void overview.refetch()}>Reload</Button>}
      />
    );
  }

  const monitors = overview.data?.monitors ?? [];
  const live = monitors.filter(monitor => monitor.active);
  const up = live.filter(monitor => monitor.status === "up").length;
  const down = live.filter(monitor => monitor.status === "down").length;
  const latencies = live.map(monitor => monitor.summary.avgLatencyMs).filter((value): value is number => value !== null);
  const averageLatency = latencies.length ? Math.round(latencies.reduce((total, value) => total + value, 0) / latencies.length) : null;

  return (
    <>
      <PageHeader
        eyebrow="Delivery health"
        title="Project monitor"
        description="Every project we ship, checked live from the server: up or down, how fast it answers, and how it has behaved recently."
        actions={
          <>
            {canManage && <Button icon={<Plus size={14} />} onClick={openCreate}>Add project</Button>}
            <Button variant="primary" icon={<RefreshCw size={14} className={check.isPending ? "bx-spin" : ""} />} loading={check.isPending} onClick={() => check.mutate({})}>
              Check now
            </Button>
          </>
        }
      />

      <div className="bx-mon-stats">
        <div className="bx-mon-stat">
          <span>Projects tracked</span>
          <b>{monitors.length}</b>
          <small>{live.length} actively checked</small>
        </div>
        <div className="bx-mon-stat">
          <span>Operational</span>
          <b className="good">{up}</b>
          <small>{down === 0 ? "Everything answers" : `${down} not answering`}</small>
        </div>
        <div className="bx-mon-stat">
          <span>Unreachable</span>
          <b className={down ? "bad" : ""}>{down}</b>
          <small>{down ? "Retry or open the site" : "No failures in the latest check"}</small>
        </div>
        <div className="bx-mon-stat">
          <span>Average response</span>
          <b>{averageLatency === null ? "—" : `${averageLatency} ms`}</b>
          <small>Across healthy checks</small>
        </div>
      </div>

      <Card flush>
        <div className="bx-toolbar">
          <div className="bx-row-title" style={{ paddingLeft: 2 }}>
            <b style={{ fontSize: 12.5 }}>Project status</b>
            <small>Last checked {overview.data ? relativeTime(overview.data.checkedAt) : "—"}</small>
          </div>
          <div className="bx-toolbar-spacer" />
          {check.isPending && (
            <span className="bx-muted" style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Clock3 size={12} /> Checking every site…
            </span>
          )}
        </div>

        {monitors.length === 0 ? (
          <Empty
            icon={<Activity size={18} />}
            title="Nothing is being monitored yet"
            description="Add the sites we run so their health shows up here."
            action={canManage ? <Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>Add project</Button> : undefined}
          />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table bx-mon-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Status</th>
                  <th className="right">Response</th>
                  <th>Uptime</th>
                  <th>Recent checks</th>
                  <th>Last check</th>
                  <th style={{ width: 108 }} />
                </tr>
              </thead>
              <tbody>
                {monitors.map(monitor => {
                  const meta = STATUS_META[monitor.status as keyof typeof STATUS_META] ?? STATUS_META.unknown;
                  const host = monitor.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
                  return (
                    <tr key={monitor.id}>
                      <td>
                        <div className="bx-row-title">
                          <b>
                            <Link href={`/monitor/${monitor.id}`} className="bx-mon-link">
                              {monitor.name}
                            </Link>
                          </b>
                          <small>
                            <a href={monitor.url} target="_blank" rel="noreferrer" className="bx-mon-link">
                              {host} <ExternalLink size={10} />
                            </a>
                            {monitor.repo ? ` · ${monitor.repo}` : ""}
                            {monitor.environment !== "production" ? ` · ${monitor.environment}` : ""}
                          </small>
                        </div>
                      </td>
                      <td>
                        <span className={cls("bx-mon-state", monitor.status)}>
                          <i /> {meta.label}
                        </span>
                      </td>
                      <td className="right num">
                        {monitor.latest ? `${monitor.latest.latencyMs} ms` : "—"}
                        {monitor.latest && <small className="bx-muted" style={{ display: "block", fontSize: 10.5 }}>{monitor.latest.detail}</small>}
                      </td>
                      <td>
                        {monitor.summary.uptime === null ? (
                          <span className="bx-muted">—</span>
                        ) : (
                          <div className="bx-mon-uptime">
                            <b>{monitor.summary.uptime}%</b>
                            <small>{monitor.summary.checks} check{monitor.summary.checks === 1 ? "" : "s"}</small>
                          </div>
                        )}
                      </td>
                      <td>
                        {monitor.history.length === 0 ? (
                          <span className="bx-muted" style={{ fontSize: 11 }}>No checks yet</span>
                        ) : (
                          <div className="bx-mon-strip" aria-label={`${monitor.summary.up} of ${monitor.summary.checks} checks healthy`}>
                            {monitor.history.map(point => (
                              <span
                                key={point.checkedAt}
                                className={point.ok ? "ok" : "bad"}
                                title={`${new Date(point.checkedAt).toLocaleString()} · ${point.latencyMs} ms`}
                              />
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="num" style={{ fontSize: 11.5 }}>{relativeTime(monitor.summary.lastCheckedAt) || "—"}</td>
                      <td>
                        <div className="bx-mon-actions">
                          <button
                            className="bx-icon-btn"
                            aria-label={`Check ${monitor.name} now`}
                            title="Check now"
                            disabled={check.isPending}
                            onClick={() => check.mutate({ ids: [monitor.id] })}
                          >
                            <RefreshCw size={13} className={check.isPending ? "bx-spin" : ""} />
                          </button>
                          {canManage && (
                            <>
                              <button className="bx-icon-btn" aria-label={`Edit ${monitor.name}`} title="Edit" onClick={() => openEdit(monitor)}>
                                <Pencil size={13} />
                              </button>
                              <button
                                className="bx-icon-btn"
                                aria-label={`Remove ${monitor.name}`}
                                title="Remove"
                                onClick={() => {
                                  if (window.confirm(`Stop monitoring ${monitor.name}? Its check history is deleted.`)) remove.mutate({ id: monitor.id });
                                }}
                              >
                                <Trash2 size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div style={{ marginTop: 14 }}>
        <BridgePanel />
      </div>

      <p className="bx-muted" style={{ fontSize: 11.5, marginTop: 12, display: "flex", alignItems: "center", gap: 7 }}>
        <AlertTriangle size={13} />
        Checks run from the server whenever this page opens or someone presses Check now — there is no background schedule, so a quiet night is not a guarantee.
      </p>

      {formOpen && (
        <Modal
          title={editing ? "Edit monitored project" : "Add a project to monitor"}
          subtitle="The server calls the address and records the answer."
          onClose={() => { setFormOpen(false); setEditing(null); }}
          footer={
            <>
              <Button onClick={() => { setFormOpen(false); setEditing(null); }}>Cancel</Button>
              <Button
                variant="primary"
                loading={create.isPending || update.isPending}
                disabled={!form.name.trim() || !form.url.trim()}
                onClick={submit}
              >
                {editing ? "Save changes" : "Add project"}
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Project name *" className="full">
              <Input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="BKM Associates" />
            </Field>
            <Field label="Address *" className="full">
              <Input value={form.url} onChange={event => setForm({ ...form, url: event.target.value })} placeholder="https://example.vercel.app" />
            </Field>
            <Field label="Environment">
              <Select value={form.environment} onChange={event => setForm({ ...form, environment: event.target.value })}>
                {ENVIRONMENTS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Repository">
              <Input value={form.repo} onChange={event => setForm({ ...form, repo: event.target.value })} placeholder="owner/repository" />
            </Field>
            <Field label="What it is" className="full">
              <Textarea value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="Who uses it and what it does…" />
            </Field>
          </div>
          {editing && (
            <p className="bx-hint" style={{ marginTop: 10 }}>
              <CheckCircle2 size={12} /> Removing a project also deletes its recorded checks.
            </p>
          )}
        </Modal>
      )}
    </>
  );
}
