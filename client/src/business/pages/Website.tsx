import { Activity, ExternalLink, ShoppingBag, UserPlus, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Card, Empty, Loading, PageHeader, StatusBadge } from "../ui";

const labels: Record<string, string> = { visitor: "Visitor", order: "Order", subscriber: "Subscriber", analytics: "Analytics", whatsapp: "WhatsApp" };

export default function Website() {
  const events = trpc.website.list.useQuery({ limit: 150 });
  if (events.isLoading) return <Loading label="Loading public website activity" />;
  if (events.error) return <Empty icon={<Activity size={18} />} title="Website activity unavailable" description={events.error.message} />;
  const rows = events.data ?? [];
  const counts = rows.reduce<Record<string, number>>((all, row) => ({ ...all, [row.eventType]: (all[row.eventType] ?? 0) + 1 }), {});

  return (
    <>
      <PageHeader eyebrow="Connected public site" title="Website activity" description="Visitors and conversion events mirrored from agentsplus.online into this workspace." actions={<a className="bx-btn bx-btn-ghost" href="https://agentsplus.online" target="_blank" rel="noreferrer">Open public site <ExternalLink size={13} /></a>} />
      <div className="bx-stats">
        <article className="bx-stat"><div className="bx-stat-label"><Users size={13} /> Visitors</div><div className="bx-stat-value">{counts.visitor ?? 0}</div><div className="bx-stat-note">Recent visitor sessions</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><ShoppingBag size={13} /> Orders</div><div className="bx-stat-value">{counts.order ?? 0}</div><div className="bx-stat-note">Customer inquiries and orders</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><UserPlus size={13} /> Subscribers</div><div className="bx-stat-value">{counts.subscriber ?? 0}</div><div className="bx-stat-note">Newsletter sign-ups</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><Activity size={13} /> Tracked events</div><div className="bx-stat-value">{rows.length}</div><div className="bx-stat-note">Analytics and WhatsApp included</div></article>
      </div>
      <Card flush>
        {rows.length === 0 ? <Empty icon={<Activity size={18} />} title="No website activity yet" description="The bridge is ready. New public-site activity will appear here." /> : <div className="bx-table-wrap"><table className="bx-table"><thead><tr><th>Type</th><th>Visitor / contact</th><th>Service</th><th>Source</th><th>Status</th><th>When</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><StatusBadge status={row.eventType} label={labels[row.eventType] ?? row.eventType} /></td><td><div className="bx-row-title"><b>{row.name || row.email || row.visitorId || "Anonymous visitor"}</b><small>{row.email || row.page || row.summary || ""}</small></div></td><td>{row.service || "—"}</td><td>{row.source || "Direct"}</td><td>{row.status || "—"}</td><td>{new Date(row.occurredAt).toLocaleString("en-KE", { dateStyle: "medium", timeStyle: "short" })}</td></tr>)}</tbody></table></div>}
      </Card>
    </>
  );
}
