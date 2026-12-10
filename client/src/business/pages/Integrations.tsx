import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowUpRight, CheckCircle2, Clock3, Cloud, FileText, HardDrive, Loader2, LockKeyhole, RefreshCw, ShieldCheck, Unplug, WifiOff } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { relativeTime } from "../format";
import { Badge, Card, Empty, Loading, PageHeader } from "../ui";

type GoogleStatus = { configured: boolean; connected: boolean; accountEmail: string | null; connectedAt: string | null; readyToConnect: boolean };
type GoogleOverview = { events: Array<{ id?: string; summary?: string; start?: { dateTime?: string; date?: string }; htmlLink?: string }>; files: Array<{ id?: string; name?: string; mimeType?: string; modifiedTime?: string; webViewLink?: string }> };
const dateLabel = (value?: string) => value ? new Date(value).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: value.includes("T") ? "numeric" : undefined, minute: value.includes("T") ? "2-digit" : undefined }) : "Date not set";

export default function Integrations() {
  const [location, navigate] = useLocation();
  const session = trpc.business.session.useQuery();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [overview, setOverview] = useState<GoogleOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const canManage = Boolean(session.data?.permissions.team);
  const infra = trpc.infra.status.useQuery(undefined, { enabled: Boolean(session.data?.permissions.monitor) });

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/integrations/google/status", { cache: "no-store" });
      const data = await response.json() as GoogleStatus & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not read integration status");
      setStatus(data);
      if (data.connected) {
        const result = await fetch("/api/integrations/google/overview", { cache: "no-store" });
        const payload = await result.json() as GoogleOverview & { error?: string };
        if (!result.ok) throw new Error(payload.error || "Google data is temporarily unavailable");
        setOverview(payload);
      } else setOverview(null);
    } catch (error) {
      setStatus(null);
      toast.error(error instanceof Error ? error.message : "Integrations could not be loaded");
    } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("google") === "connected") toast.success("Google Workspace connected", { description: "Calendar and Drive access is ready." });
    const error = params.get("google_error");
    if (error) toast.error("Google connection needs attention", { description: error });
    if (params.has("google") || params.has("google_error")) {
      params.delete("google"); params.delete("google_error");
      navigate(`${location.split("?")[0]}${params.size ? `?${params}` : ""}`, { replace: true });
    }
  }, [location, navigate]);

  const sync = async () => { setSyncing(true); await load(); setSyncing(false); if (status?.connected) toast.success("Workspace data refreshed"); };
  const disconnect = async () => {
    if (!window.confirm("Disconnect Google Workspace? AgentPlus will delete the saved authorization tokens.")) return;
    setDisconnecting(true);
    try {
      const response = await fetch("/api/integrations/google/disconnect", { method: "POST" });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Could not disconnect Google");
      toast.success("Google Workspace disconnected"); await load();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not disconnect Google"); }
    finally { setDisconnecting(false); }
  };

  if (loading && !status) return <Loading label="Loading integrations" />;
  return (
    <>
      <PageHeader eyebrow="DEVELOPER TOOLCHAIN" title="Integrations" description="Connect the tools your team builds with. Permissions are explicit, tokens are encrypted, and disconnected means disconnected." actions={<button className="bx-btn bx-btn-outline" onClick={() => void sync()} disabled={syncing}><RefreshCw size={14} className={syncing ? "bx-spin" : ""} /> Refresh status</button>} />
      <section className="bx-integrations-hero" aria-label="Integration platform introduction">
        <div className="bx-integrations-hero-copy"><span className="bx-integrations-kicker"><span className="bx-live-dot" /> CONNECTED WORK, CLEAR SIGNAL</span><h2>Make your stack<br /><em>work as one.</em></h2><p>Pull the right context into your workspace and give delivery a cleaner path from brief to build.</p></div>
        <div className="bx-integration-orbit" aria-hidden="true"><span className="orbit-node orbit-google">G</span><span className="orbit-node orbit-core">A+</span><span className="orbit-node orbit-drive"><HardDrive size={15} /></span><span className="orbit-node orbit-calendar"><Clock3 size={15} /></span><i /><i /><i /></div>
      </section>
      <div className="bx-integration-section-head"><div><span className="bx-eyebrow">AVAILABLE NOW</span><h2>Workspace connections</h2></div><span className="bx-integration-count">01 CONNECTOR</span></div>
      <div className="bx-integration-main-grid">
        <Card className="bx-google-card">
          <div className="bx-google-card-top"><div className="bx-google-mark" aria-hidden="true">G</div><div className="bx-google-heading"><div><span className="bx-integration-eyebrow">GOOGLE WORKSPACE</span><h3>Calendar + Drive</h3></div><span className={status?.connected ? "bx-connection-state connected" : "bx-connection-state"}><i />{status?.connected ? "Connected" : status?.configured ? "Ready to connect" : "Setup required"}</span></div></div>
          <p className="bx-integration-description">See upcoming meetings and recently updated Drive files alongside your project work. Read-only scopes; AgentPlus never edits your Google data.</p>
          <div className="bx-scope-list"><span><CheckCircle2 size={14} /> Calendar events · read only</span><span><CheckCircle2 size={14} /> Drive file names · read only</span><span><LockKeyhole size={14} /> Tokens encrypted at rest</span></div>
          {status?.connected && <div className="bx-connected-account"><span className="bx-google-avatar">G</span><span><b>{status.accountEmail}</b><small>Connected to this workspace</small></span><ShieldCheck size={16} /></div>}
          {!status?.connected && !status?.configured && <div className="bx-setup-callout"><b>One-time setup needed</b><span>Add the Google OAuth credentials and encryption key to the Vercel project, run migration <code>0006_google_workspace_connections.sql</code>, then this button will launch Google consent.</span></div>}
          <div className="bx-google-actions">{status?.connected ? <button className="bx-btn bx-btn-danger" onClick={() => void disconnect()} disabled={disconnecting}>{disconnecting ? <Loader2 size={14} className="bx-spin" /> : <Unplug size={14} />} Disconnect</button> : <a className={status?.configured && canManage ? "bx-btn bx-btn-orange" : "bx-btn bx-btn-outline bx-btn-disabled"} aria-disabled={!status?.configured || !canManage} href={status?.configured && canManage ? "/api/integrations/google/start" : undefined} onClick={event => { if (!status?.configured || !canManage) event.preventDefault(); }}>{status?.configured ? "Connect Google" : "Configure Google first"} <ArrowUpRight size={14} /></a>}<small>{canManage ? "Workspace admins only" : "Ask a workspace admin to connect"}</small></div>
        </Card>
        <Card title="Live from Google" subtitle="A quick operational snapshot" actions={status?.connected ? <button className="bx-btn bx-btn-ghost bx-btn-sm" onClick={() => void sync()} disabled={syncing}><RefreshCw size={13} /> Sync</button> : undefined}>
          {!status?.connected ? <Empty icon={<Cloud size={18} />} title="Your data stays yours" description="Connect an admin-authorized Google account to preview meetings and Drive updates here." /> : syncing || !overview ? <Loading label="Fetching Calendar and Drive" /> : <div className="bx-google-overview"><div><div className="bx-google-list-head"><span><Clock3 size={14} /> UPCOMING CALENDAR</span><small>14 DAYS</small></div>{overview.events.length ? overview.events.map(event => <a className="bx-google-row" key={event.id} href={event.htmlLink || "https://calendar.google.com"} target="_blank" rel="noreferrer"><span className="bx-google-row-icon"><Clock3 size={14} /></span><span><b>{event.summary || "Untitled event"}</b><small>{dateLabel(event.start?.dateTime || event.start?.date)}</small></span><ArrowUpRight size={13} /></a>) : <p className="bx-google-empty">No upcoming events found.</p>}</div><div><div className="bx-google-list-head"><span><FileText size={14} /> RECENT DRIVE FILES</span><small>LAST UPDATED</small></div>{overview.files.length ? overview.files.map(file => <a className="bx-google-row" key={file.id} href={file.webViewLink || "https://drive.google.com"} target="_blank" rel="noreferrer"><span className="bx-google-row-icon drive"><HardDrive size={14} /></span><span><b>{file.name || "Untitled file"}</b><small>{file.modifiedTime ? dateLabel(file.modifiedTime) : "Recently edited"}</small></span><ArrowUpRight size={13} /></a>) : <p className="bx-google-empty">No Drive files found.</p>}</div></div>}
        </Card>
      </div>
      {session.data?.permissions.monitor && (
        <>
          <div className="bx-integration-section-head next"><div><span className="bx-eyebrow">INFRASTRUCTURE</span><h2>Deployments</h2></div><span className="bx-integration-count">{infra.data?.configured ? "CONNECTED" : "NOT CONNECTED"}</span></div>
          <Card>
            <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
              <span className="bx-roadmap-icon vercel">▲</span>
              <div style={{ flex: "1 1 300px" }}>
                <b>Vercel</b>
                <p className="bx-muted" style={{ fontSize: 12.5, margin: "4px 0 9px" }}>
                  Deployment status for the projects in your monitor. The token stays on the server and is never sent to the browser.
                </p>
                {infra.isLoading ? (
                  <Loading label="Reading the Vercel connection" />
                ) : infra.data ? (
                  <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
                    <Badge tone={infra.data.configured ? "green" : "slate"}>{infra.data.configured ? "Token set" : "No token"}</Badge>
                    <Badge tone="blue">{infra.data.linked} of {infra.data.monitors} projects linked</Badge>
                    {infra.data.lastCapturedAt && <Badge tone="slate">Last read {relativeTime(infra.data.lastCapturedAt)}</Badge>}
                  </div>
                ) : (
                  <p className="bx-muted" style={{ fontSize: 12 }}>{infra.error?.message ?? "The connection state could not be read."}</p>
                )}
                <p className="bx-hint" style={{ marginTop: 9 }}>
                  <WifiOff size={12} /> {infra.data?.usageNote ?? "CPU and invocation counts need a Vercel plan that exposes metrics."}
                </p>
                {!infra.data?.configured && (
                  <p className="bx-hint">
                    <LockKeyhole size={12} /> Add <code>VERCEL_TOKEN</code> (and <code>VERCEL_TEAM_ID</code> if the token spans teams) in
                    Vercel → Settings → Environment Variables, then link each project from the monitor.
                  </p>
                )}
              </div>
              <Link href="/monitor" className="bx-btn bx-btn-outline bx-btn-sm">
                Open monitor <ArrowUpRight size={13} />
              </Link>
            </div>
          </Card>
        </>
      )}
      <div className="bx-integration-section-head next"><div><span className="bx-eyebrow">ON THE ROADMAP</span><h2>More of your stack, next</h2></div><span className="bx-integration-count">NOT CONNECTED</span></div>
      <div className="bx-integration-roadmap">
        <article><span className="bx-roadmap-icon github">GH</span><div><b>GitHub</b><p>Repository activity, pull requests, release context.</p></div><span className="bx-roadmap-tag">PLANNED</span></article>
        <article><span className="bx-roadmap-icon slack">#</span><div><b>Slack</b><p>Delivery updates and team alerts in the right channel.</p></div><span className="bx-roadmap-tag">PLANNED</span></article>
        <article><span className="bx-roadmap-icon mpesa">M</span><div><b>M-Pesa</b><p>Payment status visibility for the Kenyan workflow.</p></div><span className="bx-roadmap-tag">PLANNED</span></article>
      </div>
    </>
  );
}
