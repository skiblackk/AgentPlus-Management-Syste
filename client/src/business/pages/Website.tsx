import { Activity, ExternalLink, Globe2, Headphones, ShieldCheck, ShoppingBag, UserPlus, Users } from "lucide-react";
>>>>>>> 4665f21 (Display Retell conversation leads)
import { trpc } from "@/lib/trpc";
import { Card, Empty, Loading, PageHeader, StatusBadge } from "../ui";
import { countryLabel } from "../format";
import { SiteAdminHistory } from "../SiteAdminHistory";

const labels: Record<string, string> = { visitor: "Visitor", order: "Order", subscriber: "Subscriber", analytics: "Analytics", whatsapp: "WhatsApp" };

export default function Website() {
  const events = trpc.website.list.useQuery({ limit: 150 });
  const siteHistory = trpc.site.history.useQuery(undefined, { retry: 0 });
  if (events.isLoading) return <Loading label="Loading public website activity" />;
  if (events.error) return <Empty icon={<Activity size={18} />} title="Website activity unavailable" description={events.error.message} />;

  const rows = events.data ?? [];
  const counts = rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.eventType]: (all[row.eventType] ?? 0) + 1 }), {});
  const voiceLeads = rows.filter(row => row.eventType === "order" && row.source === "retell-voice");
  const countries = rows.reduce<Record<string, number>>((all, row) => (row.country ? { ...all, [row.country]: (all[row.country] ?? 0) + 1 } : all), {});
  const ranked = Object.entries(countries).sort((a, b) => b[1] - a[1]);
  const unknown = rows.filter(row => !row.country).length;

  const site = siteHistory.data;
  const siteVisitors = site?.counts?.visitor ?? 0;
  const siteOrders = site?.counts?.order ?? 0;
  const siteSubscribers = site?.counts?.subscriber ?? 0;
  const siteCountries = site?.countries?.length ?? 0;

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

      {site?.connected && (
        <div className="bx-stats" style={{ marginBottom: 14 }}>
          <article className="bx-stat">
            <span className="bx-stat-accent green" />
            <div className="bx-stat-label"><Users size={13} /> Visitors</div>
            <div className="bx-stat-value">{siteVisitors}</div>
            <div className="bx-stat-note">Public site visits</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><ShoppingBag size={13} /> Orders</div>
            <div className="bx-stat-value">{siteOrders}</div>
            <div className="bx-stat-note">Customer inquiries and orders</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><UserPlus size={13} /> Subscribers</div>
            <div className="bx-stat-value">{siteSubscribers}</div>
            <div className="bx-stat-note">Newsletter sign-ups</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><Headphones size={13} /> Retell leads</div>
            <div className="bx-stat-value">{voiceLeads.length}</div>
            <div className="bx-stat-note">Transcript-backed conversations</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><Globe2 size={13} /> Countries</div>
            <div className="bx-stat-value">{siteCountries}</div>
            <div className="bx-stat-note">{siteCountries === 0 ? "No country reported yet" : `Top: ${countryLabel(site?.countries?.[0]?.country ?? "")} (${site?.countries?.[0]?.count ?? 0})`}</div>
          </article>
        </div>
      )}

      {!site?.connected && (
        <div className="bx-stats" style={{ marginBottom: 14 }}>
          <article className="bx-stat">
            <div className="bx-stat-label"><Users size={13} /> Tracked visitors</div>
            <div className="bx-stat-value">{counts.visitor ?? 0}</div>
            <div className="bx-stat-note">Recent visitor sessions</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><ShoppingBag size={13} /> Orders</div>
            <div className="bx-stat-value">{counts.order ?? 0}</div>
            <div className="bx-stat-note">Customer inquiries and orders</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><UserPlus size={13} /> Subscribers</div>
            <div className="bx-stat-value">{counts.subscriber ?? 0}</div>
            <div className="bx-stat-note">Newsletter sign-ups</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><Headphones size={13} /> Retell leads</div>
            <div className="bx-stat-value">{voiceLeads.length}</div>
            <div className="bx-stat-note">Transcript-backed conversations</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label"><Globe2 size={13} /> Countries</div>
            <div className="bx-stat-value">{ranked.length}</div>
            <div className="bx-stat-note">{ranked.length === 0 ? "No country reported yet" : `Top: ${countryLabel(ranked[0][0])} (${ranked[0][1]})`}</div>
          </article>
        </div>
      )}

      <div style={{ marginBottom: 14 }}>
        <SiteAdminHistory />
      </div>

      {ranked.length > 0 && (
        <Card title="Where tracked visits came from" subtitle={`${rows.length} events tracked${unknown > 0 ? ` · ${unknown} with no country` : ""}`}>
          <div className="bx-bridge-counts">
            {ranked.map(([code, count]) => (
              <span key={code} className="bx-bridge-count"><Globe2 size={12} /> {countryLabel(code)} <b>{count}</b></span>
            ))}
          </div>
        </Card>
      )}

      {voiceLeads.length > 0 && <section className="bx-section"><div className="bx-section-heading"><div><span className="bx-eyebrow">Retell AI</span><h2>Conversation leads</h2></div><span className="bx-muted">Live transcript webhook intake</span></div><div className="bx-card-grid">{voiceLeads.slice(0, 6).map(row => { const payload = (row.payload ?? {}) as Record<string, unknown>; const transcript = String(payload.transcript || payload.customerRequest || ""); const summary = String(payload.leadSummary || row.summary || ""); return <article className="bx-card" key={`voice-${row.id}`}><div className="bx-card-top"><StatusBadge status={row.status || "new"} label={row.status === "lead-review" ? "Lead review" : "New voice lead"} /><small>{new Date(row.occurredAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</small></div><h3>{row.name || row.email || "Voice caller"}</h3><p className="bx-muted">{row.email || row.phone || "Contact details not provided"} · {row.service || "AgentPlusAI voice inquiry"}</p>{summary && <p><b>Summary:</b> {summary}</p>}<details><summary>View transcript and requirements</summary><p className="bx-transcript">{transcript || "Transcript is not available yet; Retell may send a later transcript update."}</p></details></article>})}</div></section>}

      <Card flush>
        {rows.length === 0 ? (
          <Empty icon={<Activity size={18} />} title="No website activity yet" description="The bridge is ready. New public-site activity will appear here." />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Visitor / contact</th>
                  <th>Country</th>
                  <th>Service</th>
                  <th>Page / source</th>
                  <th>Status</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id}>
                    <td>{labels[row.eventType] ?? row.eventType}</td>
                    <td>
                      <div className="bx-row-title">
                        <b>{row.name || row.email || row.visitorId || "Anonymous visitor"}</b>
                        <small>{row.email || row.summary || row.visitorId || ""}</small>
                      </div>
                    </td>
                    <td>{row.country ? countryLabel(row.country) : <span className="bx-muted">Unknown</span>}</td>
                    <td>{row.service || "—"}</td>
                    <td>
                      <div className="bx-row-title">
                        <b>{row.page || "—"}</b>
                        <small>{row.source || "Direct"}</small>
                      </div>
                    </td>
                    <td>{row.status || "—"}</td>
                    <td>{new Date(row.occurredAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="bx-hint">Every change made inside this workspace, with who made it, is in the <Link className="bx-link" href="/admin">admin control room</Link>.</p>
    </>
  );
}
