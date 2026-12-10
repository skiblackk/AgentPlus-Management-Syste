import { useState } from "react";
import { Link, useParams } from "wouter";
import { Activity, AlertTriangle, ArrowLeft, CheckCircle2, ExternalLink, GitCommitHorizontal, Link2, RefreshCw, Rocket, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { relativeTime, shortDate } from "../format";
import { Badge, Button, Card, Empty, Field, Input, Loading, PageHeader, cls } from "../ui";

const DEPLOY_TONE: Record<string, "green" | "red" | "amber" | "slate"> = {
  READY: "green",
  ERROR: "red",
  BUILDING: "amber",
  QUEUED: "amber",
  INITIALIZING: "amber",
  CANCELED: "slate",
};

const STATUS_META = {
  up: { label: "Operational", tone: "green" as const },
  down: { label: "Unreachable", tone: "red" as const },
  unknown: { label: "Not checked yet", tone: "slate" as const },
  paused: { label: "Paused", tone: "amber" as const },
};

/** The mapping form only appears for owners and admins, so it owns its own draft. */
function VercelLinkForm({ monitorId, current, disabled }: { monitorId: number; current: string | null; disabled: boolean }) {
  const utils = trpc.useUtils();
  const [projectId, setProjectId] = useState(current ?? "");
  const connect = trpc.infra.connect.useMutation({
    onSuccess: async () => {
      toast.success("Vercel project connected");
      await Promise.all([utils.infra.project.invalidate({ id: monitorId }), utils.infra.status.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
      <Field label="Vercel project id or name" className="full">
        <Input
          value={projectId}
          onChange={event => setProjectId(event.target.value)}
          placeholder="prj_… or agentplussystem"
          disabled={disabled}
        />
      </Field>
      <Button
        variant="primary"
        loading={connect.isPending}
        disabled={disabled || !projectId.trim()}
        onClick={() => connect.mutate({ id: monitorId, projectId: projectId.trim() })}
      >
        {current ? "Save mapping" : "Connect project"}
      </Button>
    </div>
  );
}

export default function MonitorDetail() {
  const params = useParams<{ id: string }>();
  const monitorId = Number(params.id);
  const utils = trpc.useUtils();
  const query = trpc.infra.project.useQuery({ id: monitorId }, { enabled: Number.isFinite(monitorId) && monitorId > 0 });

  const check = trpc.monitor.check.useMutation({
    onSuccess: async () => {
      toast.success("Check recorded");
      await utils.infra.project.invalidate({ id: monitorId });
    },
    onError: error => toast.error(error.message),
  });

  const refresh = trpc.infra.refresh.useMutation({
    onSuccess: async () => {
      toast.success("Vercel read");
      await Promise.all([utils.infra.project.invalidate({ id: monitorId }), utils.infra.status.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const disconnect = trpc.infra.disconnect.useMutation({
    onSuccess: async () => {
      toast.success("Vercel project disconnected");
      await Promise.all([utils.infra.project.invalidate({ id: monitorId }), utils.infra.status.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  if (query.isLoading) return <Loading label="Loading project health" />;
  if (query.error || !query.data) {
    return (
      <Empty
        icon={<Activity size={18} />}
        title="Project not found"
        description={query.error?.message ?? "This project may have been removed from the monitor."}
        action={<Link href="/monitor" className="bx-btn">Back to the monitor</Link>}
      />
    );
  }

  const { monitor, summary, status, latest, history, link, snapshot, vercel } = query.data;
  const meta = STATUS_META[status];
  const host = monitor.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const deployments = snapshot?.deployments ?? [];
  const newest = deployments[0] ?? null;

  return (
    <>
      <Link href="/monitor" className="bx-btn bx-btn-ghost bx-btn-sm" style={{ marginBottom: 10 }}>
        <ArrowLeft size={14} /> All projects
      </Link>

      <PageHeader
        eyebrow={`${monitor.environment} · ${host}`}
        title={monitor.name}
        description={monitor.description || "A site the server checks, with its latest deployment."}
        actions={
          <>
            <a className="bx-btn bx-btn-outline" href={monitor.url} target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> Open site
            </a>
            <Button loading={check.isPending} icon={<Activity size={14} />} onClick={() => check.mutate({ ids: [monitor.id] })}>
              Check now
            </Button>
            <Button
              variant="primary"
              loading={refresh.isPending}
              disabled={!vercel.configured || !link}
              icon={<RefreshCw size={14} />}
              onClick={() => refresh.mutate({ id: monitor.id })}
            >
              Read Vercel
            </Button>
          </>
        }
      />

      <div className="bx-mon-stats">
        <div className="bx-mon-stat">
          <span>Status</span>
          <b className={status === "up" ? "good" : status === "down" ? "bad" : ""}>{meta.label}</b>
          <small>{latest ? `${latest.statusCode || "no code"} · ${latest.detail}` : "No check recorded yet"}</small>
        </div>
        <div className="bx-mon-stat">
          <span>Uptime</span>
          <b>{summary.uptime === null ? "—" : `${summary.uptime}%`}</b>
          <small>{summary.checks} check{summary.checks === 1 ? "" : "s"} kept</small>
        </div>
        <div className="bx-mon-stat">
          <span>Average response</span>
          <b>{summary.avgLatencyMs === null ? "—" : `${summary.avgLatencyMs} ms`}</b>
          <small>Across healthy checks</small>
        </div>
        <div className="bx-mon-stat">
          <span>Last check</span>
          <b style={{ fontSize: 15 }}>{relativeTime(summary.lastCheckedAt) || "—"}</b>
          <small>{summary.lastCheckedAt ? shortDate(summary.lastCheckedAt.slice(0, 10)) : "Never called"}</small>
        </div>
      </div>

      <div className="bx-grid bx-grid-2">
        <Card
          title={
            <span className="bx-bridge-title">
              <Rocket size={14} /> Deployment
              {newest && <Badge tone={DEPLOY_TONE[newest.state] ?? "slate"}>{newest.state}</Badge>}
            </span>
          }
          subtitle={snapshot ? `Read from Vercel ${relativeTime(snapshot.capturedAt)}` : "No Vercel answer stored yet"}
        >
          {!vercel.configured ? (
            <Empty
              icon={<WifiOff size={18} />}
              title="Vercel is not connected"
              description="Add VERCEL_TOKEN to the server environment. Until then deployment status is unavailable, not unknown."
            />
          ) : !link ? (
            <Empty
              icon={<Link2 size={18} />}
              title="No Vercel project linked"
              description="Link this site to the Vercel project that builds it, then read its deployments."
            />
          ) : !snapshot ? (
            <Empty
              icon={<Rocket size={18} />}
              title="Nothing read yet"
              description="Press Read Vercel to fetch this project's newest deployments."
              action={<Button loading={refresh.isPending} onClick={() => refresh.mutate({ id: monitor.id })}>Read Vercel</Button>}
            />
          ) : (
            <>
              {newest ? (
                <div className="bx-row-title" style={{ marginBottom: 10 }}>
                  <b style={{ fontSize: 13 }}>
                    {newest.target === "production" ? "Production build" : newest.target || "Preview build"}
                    {newest.commitRef ? <span className="bx-muted"> · {newest.commitRef}</span> : null}
                  </b>
                  <small>
                    {newest.commitMessage || "No commit message"} · {relativeTime(new Date(newest.createdAt).toISOString())}
                  </small>
                  {newest.url ? (
                    <a href={`https://${newest.url}`} target="_blank" rel="noreferrer" className="bx-mon-link" style={{ fontSize: 11.5 }}>
                      Open deployment <ExternalLink size={10} />
                    </a>
                  ) : null}
                </div>
              ) : (
                <p className="bx-muted" style={{ fontSize: 12 }}>Vercel returned no deployments for this project.</p>
              )}

              {deployments.length > 1 && (
                <div className="bx-table-wrap">
                  <table className="bx-table">
                    <thead>
                      <tr>
                        <th>State</th>
                        <th>Commit</th>
                        <th>Target</th>
                        <th>Created</th>
                      </tr>
                    </thead>
                    <tbody>
                      {deployments.slice(1, 8).map(deployment => (
                        <tr key={deployment.id}>
                          <td><Badge tone={DEPLOY_TONE[deployment.state] ?? "slate"}>{deployment.state}</Badge></td>
                          <td>
                            <span className="bx-row-title">
                              <b style={{ fontSize: 12 }}>{deployment.commitRef ?? "—"}</b>
                              <small>{deployment.commitMessage ?? "No message"}</small>
                            </span>
                          </td>
                          <td>{deployment.target ?? "—"}</td>
                          <td className="num" style={{ fontSize: 11.5 }}>{relativeTime(new Date(deployment.createdAt).toISOString())}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Card>

        <Card
          title={
            <span className="bx-bridge-title">
              <Link2 size={14} /> Vercel connection
              <Badge tone={vercel.configured ? (link ? "green" : "amber") : "slate"}>
                {vercel.configured ? (link ? "Linked" : "No project linked") : "Not connected"}
              </Badge>
            </span>
          }
          subtitle="The token stays on the server; only the mapping is stored."
        >
          {link ? (
            <p className="bx-muted" style={{ fontSize: 12, marginBottom: 10 }}>
              Linked project <code>{link.projectId}</code>
              {monitor.repo ? ` · repository ${monitor.repo}` : ""}
            </p>
          ) : null}

          {vercel.canManage ? (
            <VercelLinkForm monitorId={monitor.id} current={link?.projectId ?? null} disabled={!vercel.configured} />
          ) : (
            <p className="bx-muted" style={{ fontSize: 12 }}>Only owners and admins can change this connection.</p>
          )}

          {link && vercel.canManage && (
            <Button
              variant="danger"
              size="sm"
              style={{ marginTop: 10 }}
              loading={disconnect.isPending}
              onClick={() => {
                if (window.confirm("Disconnect this Vercel project? The stored deployment history stays.")) {
                  disconnect.mutate({ id: monitor.id });
                }
              }}
            >
              Disconnect
            </Button>
          )}

          <p className="bx-hint" style={{ marginTop: 10 }}>
            <AlertTriangle size={12} /> {vercel.usageNote}
          </p>
        </Card>
      </div>

      <div style={{ marginTop: 14 }}>
        <Card
          title="Probe history"
          subtitle="Server checks of the public address"
          actions={
            <Button size="sm" loading={check.isPending} icon={<RefreshCw size={13} />} onClick={() => check.mutate({ ids: [monitor.id] })}>
              Check now
            </Button>
          }
        >
          {history.length === 0 ? (
            <Empty icon={<Activity size={18} />} title="No checks recorded" description="Press Check now to record the first one." />
          ) : (
            <>
              <div className="bx-mon-strip" aria-label={`${summary.up} of ${summary.checks} checks healthy`} style={{ marginBottom: 10 }}>
                {history.map(point => (
                  <span
                    key={point.checkedAt}
                    className={point.ok ? "ok" : "bad"}
                    title={`${new Date(point.checkedAt).toLocaleString()} · ${point.latencyMs} ms`}
                  />
                ))}
              </div>
              <div className="bx-table-wrap">
                <table className="bx-table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>Result</th>
                      <th className="right">Response</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.slice(-15).reverse().map(point => (
                      <tr key={point.checkedAt}>
                        <td className="num" style={{ fontSize: 11.5 }}>{relativeTime(point.checkedAt)}</td>
                        <td>
                          <span className={cls("bx-mon-state", point.ok ? "up" : "down")}>
                            <i /> {point.ok ? "Answered" : "Failed"}
                          </span>
                        </td>
                        <td className="right num">{point.latencyMs} ms</td>
                        <td style={{ fontSize: 11.5 }}>{point.detail || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>

      <p className="bx-muted" style={{ fontSize: 11.5, marginTop: 12, display: "flex", alignItems: "center", gap: 7 }}>
        <CheckCircle2 size={13} />
        Vercel is read only when someone presses Read Vercel, and the answer is stored. Opening this page costs no Vercel call.
      </p>

      <p className="bx-muted" style={{ fontSize: 11.5, marginTop: 6, display: "flex", alignItems: "center", gap: 7 }}>
        <GitCommitHorizontal size={13} /> Deployments come from the linked Vercel project; the probe checks the public address.
      </p>
    </>
  );
}
