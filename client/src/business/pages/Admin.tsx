import { useLocation } from "wouter";
import {
  Activity,
  BadgeDollarSign,
  Building2,
  Database,
  FileText,
  FolderKanban,
  Globe2,
  Landmark,
  Package,
  ShieldCheck,
  Users,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { countryLabel, money, moneyEach, moneyIn, relativeTime, shortDate } from "../format";
import { Badge, Card, Empty, Loading, PageHeader, StatusBadge } from "../ui";
import { SiteAdminHistory } from "../SiteAdminHistory";

export default function ControlRoom() {
  const [, navigate] = useLocation();
  const session = trpc.business.session.useQuery();
  const query = trpc.business.admin.overview.useQuery(undefined, { retry: 1 });

  if (!session.data?.permissions.team) {
    return (
      <Empty
        icon={<ShieldCheck size={18} />}
        title="Owners and admins only"
        description="The control room exposes every record in the workspace, including the audit trail."
      />
    );
  }
  if (query.isLoading) return <Loading label="Reading the whole workspace" />;
  if (query.error || !query.data) {
    return (
      <Empty
        icon={<ShieldCheck size={18} />}
        title="Control room unavailable"
        description={query.error?.message ?? "Try again in a moment."}
      />
    );
  }

  const data = query.data;
  const counts = data.counts;

  return (
    <>
      <PageHeader
        eyebrow="Admin"
        title="Control room"
        description="Everything happening in this workspace: money, people, records and every change with who made it."
        actions={<Badge tone="violet">{data.role.replace(/_/g, " ")} access</Badge>}
      />

      <div className="bx-stats" style={{ marginBottom: 14 }}>
        <article className="bx-stat">
          <span className="bx-stat-accent green" />
          <div className="bx-stat-label"><Landmark size={13} /> Revenue received</div>
          <div className="bx-stat-value">{moneyEach(data.money.revenueByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{counts.transactions} transactions on file</div>
        </article>
        <article className="bx-stat">
          <div className="bx-stat-label"><BadgeDollarSign size={13} /> Outstanding</div>
          <div className="bx-stat-value">{moneyEach(data.money.outstandingByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{data.money.paidInvoiceCount} of {data.money.invoiceCount} invoices paid</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent blue" />
          <div className="bx-stat-label"><Building2 size={13} /> Clients</div>
          <div className="bx-stat-value">{counts.clients}</div>
          <div className="bx-stat-note">{counts.activeClients} active</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent amber" />
          <div className="bx-stat-label"><FolderKanban size={13} /> Projects</div>
          <div className="bx-stat-value">{counts.projects}</div>
          <div className="bx-stat-note">{counts.activeProjects} in delivery</div>
        </article>
      </div>

      <div className="bx-grid bx-grid-3" style={{ marginBottom: 14 }}>
        <Card title="Workspace health" subtitle="Records the whole app reads from">
          <ul className="bx-simple-list">
            <li><span><FileText size={13} /> Billing documents</span><b>{counts.documents}</b></li>
            <li><span><Package size={13} /> Catalogue services</span><b>{counts.services}</b></li>
            <li><span><Database size={13} /> Assistant messages</span><b>{counts.assistantMessages}</b></li>
            <li><span><Users size={13} /> Team accounts</span><b>{data.members.length}</b></li>
            <li>
              <span><ShieldCheck size={13} /> Placeholder rows</span>
              <b>{counts.placeholders === 0 ? "Clean" : counts.placeholders}</b>
            </li>
          </ul>
          {counts.placeholders > 0 && (
            <p className="bx-hint">
              Old zero-price placeholders are still in the catalogue.{" "}
              <a className="bx-link" onClick={() => navigate("/services")}>Tidy them in Services</a>.
            </p>
          )}
        </Card>

        <Card title="People & access" subtitle="Roles decide what each account can see">
          <ul className="bx-member-list">
            {data.members.map(member => (
              <li key={member.userId}>
                <span className="bx-avatar sm">{(member.name ?? member.email ?? "?").slice(0, 2).toUpperCase()}</span>
                <div>
                  <b>{member.name ?? member.email ?? `User ${member.userId}`}</b>
                  <small>{member.email ?? "No email"} · active {relativeTime(member.lastSignedIn) || "never"}</small>
                </div>
                <StatusBadge status={member.role} label={member.role.replace(/_/g, " ")} />
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Setup" subtitle="Branding and quoting defaults">
          <dl className="bx-kv" style={{ gridTemplateColumns: "120px 1fr" }}>
            <dt>Workspace</dt><dd>{data.workspace.name}</dd>
            <dt>Website</dt><dd>{data.workspace.websiteUrl || "Not set"}</dd>
            <dt>Logo</dt><dd>{data.workspace.logoUrl ? "Uploaded" : "Not set"}</dd>
            <dt>Currency</dt><dd>USD</dd>
            <dt>Revenue</dt><dd>{moneyIn(data.companyRevenue.amountMinor, data.companyRevenue.currency)} · as of {shortDate(data.companyRevenue.asOf)}</dd>
          </dl>
          <p className="bx-hint">
            Logo and website are editable from the workspace button in the sidebar.{" "}
            <a className="bx-link" onClick={() => navigate("/services")}>Open the price list</a>.
          </p>
        </Card>
      </div>

      <div className="bx-grid bx-grid-2" style={{ marginBottom: 14 }}>
        <Card title="Recent activity" subtitle="Every action taken in this workspace" flush>
          <div style={{ padding: "6px 18px 16px" }}>
            {data.activity.length === 0 ? (
              <p className="bx-muted">No activity recorded yet.</p>
            ) : (
              <ul className="bx-feed">
                {data.activity.map(row => (
                  <li key={row.id}>
                    <span className="bx-feed-icon"><Activity size={12} /></span>
                    <div>
                      <b>{row.summary}</b>
                      <small>
                        {row.actorName} · {row.kind.replace(/[._]/g, " ")} · {relativeTime(row.createdAt)}
                        {row.amountMinor ? ` · ${money(row.amountMinor)}` : ""}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card title="Audit trail" subtitle="Changes with before/after detail" flush>
          <div className="bx-table-wrap" style={{ maxHeight: 420, overflowY: "auto" }}>
            <table className="bx-table">
              <thead><tr><th>When</th><th>Action</th><th>Record</th><th>Who</th></tr></thead>
              <tbody>
                {data.audit.length === 0 && (
                  <tr><td colSpan={4}><span className="bx-muted">No audited changes yet.</span></td></tr>
                )}
                {data.audit.map(row => (
                  <tr key={row.id}>
                    <td className="num">{relativeTime(row.createdAt)}</td>
                    <td>
                      <b style={{ fontSize: 12 }}>{row.action.replace(/[._]/g, " ")}</b>
                      <div className="bx-audit-detail">{JSON.stringify(row.detail ?? {}).slice(0, 110)}</div>
                    </td>
                    <td className="num">{row.entityType} #{row.entityId}</td>
                    <td>{row.actorName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <div style={{ marginBottom: 14 }}>
        <SiteAdminHistory limit={15} />
      </div>

      <Card
        title="Website activity"
        subtitle={`${data.website.total} public-site events · ${data.website.visitors} visitors · linked to the visitors' countries`}
        flush
      >
        <div style={{ padding: "6px 18px 12px" }}>
          <div className="bx-bridge-counts">
            {data.website.countries.length === 0 && <span className="bx-muted">No country reported yet.</span>}
            {data.website.countries.map(row => (
              <span key={row.country} className="bx-bridge-count"><Globe2 size={12} /> {countryLabel(row.country)} <b>{row.count}</b></span>
            ))}
          </div>
        </div>
        <div className="bx-table-wrap">
          <table className="bx-table">
            <thead><tr><th>When</th><th>Type</th><th>Visitor</th><th>Country</th><th>Page</th><th>Source</th></tr></thead>
            <tbody>
              {data.website.rows.length === 0 && (
                <tr><td colSpan={6}><span className="bx-muted">No website activity mirrored yet.</span></td></tr>
              )}
              {data.website.rows.map(row => (
                <tr key={row.id} className="clickable" onClick={() => navigate("/website")}>
                  <td className="num">{relativeTime(row.occurredAt)}</td>
                  <td><StatusBadge status={row.eventType} label={row.eventType.replace(/_/g, " ")} /></td>
                  <td>{row.name || row.email || row.visitorId || "Anonymous visitor"}</td>
                  <td>{row.country ? countryLabel(row.country) : <span className="bx-muted">Unknown</span>}</td>
                  <td>{row.page || "—"}</td>
                  <td>{row.source || "Direct"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="bx-hint" style={{ padding: "0 18px 14px" }}>
          The full visitor list, with each country, is on the{" "}
          <a className="bx-link" onClick={() => navigate("/website")}>website activity</a> page.
        </p>
      </Card>

      <div className="bx-grid bx-grid-2" style={{ marginTop: 14 }}>
        <Card title="Latest documents" subtitle="Invoices, quotations and receipts" flush>
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Number</th><th>Client</th><th>Issued</th><th className="right">Total</th><th className="right">Balance</th><th>Status</th></tr></thead>
              <tbody>
                {data.recentDocuments.length === 0 && (
                  <tr><td colSpan={6}><span className="bx-muted">No documents yet.</span></td></tr>
                )}
                {data.recentDocuments.map(doc => (
                  <tr key={doc.id} className="clickable" onClick={() => navigate(`/documents?doc=${doc.id}`)}>
                    <td className="strong">{doc.number}</td>
                    <td>{doc.clientName}</td>
                    <td className="num">{shortDate(doc.issueDate)}</td>
                    <td className="right num">{money(doc.totalMinor)}</td>
                    <td className="right num">{money(doc.balanceMinor)}</td>
                    <td><StatusBadge status={doc.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Latest money movements" subtitle="Income and expenses" flush>
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Date</th><th>Description</th><th>Client</th><th className="right">Amount</th></tr></thead>
              <tbody>
                {data.recentTransactions.length === 0 && (
                  <tr><td colSpan={4}><span className="bx-muted">No transactions yet.</span></td></tr>
                )}
                {data.recentTransactions.map(tx => (
                  <tr key={tx.id}>
                    <td className="num">{shortDate(tx.occurredOn)}</td>
                    <td>{tx.description ?? tx.category ?? "Transaction"}</td>
                    <td>{tx.clientName ?? "—"}</td>
                    <td className="right num" style={{ color: tx.kind === "income" ? "var(--bx-green)" : "var(--bx-red)" }}>
                      {tx.kind === "income" ? "+" : "−"}{money(tx.amountMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </>
  );
}
