import { useState } from "react";
import { Activity, ExternalLink, Globe2, KeyRound, RefreshCw, ShieldCheck, ShoppingBag, UserPlus, Users } from "lucide-react";
import { Link } from "wouter";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button, Card, Empty, Field, Input, Loading, PageHeader } from "../ui";
import { countryLabel, relativeTime } from "../format";

const labels: Record<string, string> = { visitor: "Visitor", order: "Order", subscriber: "Subscriber", analytics: "Analytics", whatsapp: "WhatsApp" };
const siteKinds: Record<string, string> = { visitor: "Visitor", order: "Order", notification: "Notification" };

/** The public site's own admin history: visitors, orders and notifications, copied into this workspace. */
function SiteAdminHistory() {
  const utils = trpc.useUtils();
  const history = trpc.site.history.useQuery(undefined, { retry: 0 });
  const [password, setPassword] = useState("");

  const connect = trpc.site.connect.useMutation({
    onSuccess: result => {
      setPassword("");
      toast.success(`Connected. ${result.imported} records copied from agentsplus.online.`);
      void utils.site.history.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const sync = trpc.site.sync.useMutation({
    onSuccess: result => {
      toast.success(`${result.imported} records copied from agentsplus.online.`);
      void utils.site.history.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const disconnect = trpc.site.disconnect.useMutation({
    onSuccess: () => {
      toast.success("The public site history was removed from this workspace.");
      void utils.site.history.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  if (history.isLoading) return <Loading label="Reading the public site admin history" />;
  if (history.error || !history.data) {
    return (
      <Empty
        icon={<ShieldCheck size={18} />}
        title="Public site history unavailable"
        description={history.error?.message ?? "Try again in a moment."}
      />
    );
  }

  const data = history.data;
  const rows = data.rows.slice(0, 12);

  return (
    <Card
      title="Admin history from agentsplus.online"
      subtitle={
        data.connected
          ? `${data.rows.length} records copied from the public site · last sync ${relativeTime(data.lastSyncAt) || "not yet"}`
          : "Sign in once with the password you use at agentsplus.online/agentplus.admin"
      }
      actions={
        data.connected ? (
          <>
            <Button
              size="sm"
              icon={<RefreshCw size={13} />}
              loading={sync.isPending}
              onClick={() => sync.mutate()}
            >
              Sync now
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={disconnect.isPending}
              onClick={() => {
                if (window.confirm("Remove the public site history from this workspace and forget the saved session?")) disconnect.mutate();
              }}
            >
              Disconnect
            </Button>
          </>
        ) : undefined
      }
    >
      {data.connected ? (
        <>
          <div className="bx-bridge-counts" style={{ marginBottom: 10 }}>
            {Object.entries(data.counts).map(([kind, count]) => (
              <span key={kind} className="bx-bridge-count">
                <Globe2 size={12} /> {siteKinds[kind] ?? kind} <b>{count}</b>
              </span>
            ))}
            {data.rows.length === 0 && <span className="bx-muted">No records yet. Press Sync now.</span>}
          </div>
          {data.lastError && <p className="bx-hint" style={{ color: "var(--bx-amber, #b45309)" }}>{data.lastError}</p>}
          {rows.length > 0 && (
            <div className="bx-table-wrap">
              <table className="bx-table">
                <thead><tr><th>Kind</th><th>Record</th><th>Country</th><th>Status</th><th>When</th></tr></thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={`${row.kind}-${row.id}`}>
                      <td>{siteKinds[row.kind] ?? row.kind}</td>
                      <td>
                        <div className="bx-row-title">
                          <b>{row.title}</b>
                          <small>{row.detail || "—"}</small>
                        </div>
                      </td>
                      <td>{row.country ? countryLabel(row.country) : <span className="bx-muted">Unknown</span>}</td>
                      <td>{row.status || "—"}</td>
                      <td>{relativeTime(row.occurredAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="bx-hint" style={{ marginTop: 10 }}>
            Copied from the public site's admin area.{" "}
            <a className="bx-link" href={`${data.siteUrl}/agentplus.admin`} target="_blank" rel="noreferrer">Open the site admin</a>.
          </p>
        </>
      ) : (
        <form
          onSubmit={event => {
            event.preventDefault();
            if (password.trim()) connect.mutate({ password });
          }}
        >
          <Field
            label="Public site admin password"
            hint="The password you use at agentsplus.online/agentplus.admin. It is used once to get a session, and only that session is stored, encrypted."
          >
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              maxLength={200}
              onChange={event => setPassword(event.target.value)}
              placeholder="Site admin password"
            />
          </Field>
          <div style={{ marginTop: 10 }}>
            <Button variant="primary" type="submit" icon={<KeyRound size={13} />} loading={connect.isPending} disabled={!password.trim()}>
              Connect public site
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

export default function Website() {
  const events = trpc.website.list.useQuery({ limit: 150 });
  if (events.isLoading) return <Loading label="Loading public website activity" />;
  if (events.error) return <Empty icon={<Activity size={18} />} title="Website activity unavailable" description={events.error.message} />;
  const rows = events.data ?? [];
  const counts = rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.eventType]: (all[row.eventType] ?? 0) + 1 }), {});
  const countries = rows.reduce<Record<string, number>>((all, row) => (row.country ? { ...all, [row.country]: (all[row.country] ?? 0) + 1 } : all), {});
  const ranked = Object.entries(countries).sort((a, b) => b[1] - a[1]);
  const unknown = rows.filter(row => !row.country).length;

  return (
    <>
      <PageHeader
        eyebrow="Connected public site"
        title="Website activity"
        description="Visitors and conversion events mirrored from agentsplus.online into this workspace, with the country each visit came from."
        actions={
          <>
            <Link className="bx-btn bx-btn-ghost" href="/admin"><ShieldCheck size={13} /> Admin history</Link>
            <a className="bx-btn bx-btn-ghost" href="https://agentsplus.online" target="_blank" rel="noreferrer">Open public site <ExternalLink size={13} /></a>
          </>
        }
      />
      <div className="bx-stats">
        <article className="bx-stat"><div className="bx-stat-label"><Users size={13} /> Visitors</div><div className="bx-stat-value">{counts.visitor ?? 0}</div><div className="bx-stat-note">Recent visitor sessions</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><ShoppingBag size={13} /> Orders</div><div className="bx-stat-value">{counts.order ?? 0}</div><div className="bx-stat-note">Customer inquiries and orders</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><UserPlus size={13} /> Subscribers</div><div className="bx-stat-value">{counts.subscriber ?? 0}</div><div className="bx-stat-note">Newsletter sign-ups</div></article>
        <article className="bx-stat">
          <div className="bx-stat-label"><Globe2 size={13} /> Countries</div>
          <div className="bx-stat-value">{ranked.length}</div>
          <div className="bx-stat-note">{ranked.length === 0 ? "No country reported yet" : `Top: ${countryLabel(ranked[0][0])} (${ranked[0][1]})`}</div>
        </article>
      </div>
      <div style={{ marginBottom: 14 }}>
        <SiteAdminHistory />
      </div>
      {ranked.length > 0 && (
        <Card title="Where visits came from" subtitle={`${rows.length} events tracked${unknown > 0 ? ` · ${unknown} with no country` : ""}`}>
          <div className="bx-bridge-counts">
            {ranked.map(([code, count]) => (
              <span key={code} className="bx-bridge-count"><Globe2 size={12} /> {countryLabel(code)} <b>{count}</b></span>
            ))}
          </div>
        </Card>
      )}
      <Card flush>
        {rows.length === 0 ? <Empty icon={<Activity size={18} />} title="No website activity yet" description="The bridge is ready. New public-site activity will appear here." /> : <div className="bx-table-wrap"><table className="bx-table"><thead><tr><th>Type</th><th>Visitor / contact</th><th>Country</th><th>Service</th><th>Page / source</th><th>Status</th><th>When</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td>{labels[row.eventType] ?? row.eventType}</td><td><div className="bx-row-title"><b>{row.name || row.email || row.visitorId || "Anonymous visitor"}</b><small>{row.email || row.summary || row.visitorId || ""}</small></div></td><td>{row.country ? countryLabel(row.country) : <span className="bx-muted">Unknown</span>}</td><td>{row.service || "—"}</td><td><div className="bx-row-title"><b>{row.page || "—"}</b><small>{row.source || "Direct"}</small></div></td><td>{row.status || "—"}</td><td>{new Date(row.occurredAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</td></tr>)}</tbody></table></div>}
      </Card>
      <p className="bx-hint">Every change made inside this workspace, with who made it, is in the <Link className="bx-link" href="/admin">admin control room</Link>.</p>
    </>
  );
}
