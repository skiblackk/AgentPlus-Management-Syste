import { Link } from "wouter";
import {
  ArrowUpRight,
  CalendarClock,
  CircleDollarSign,
  FileText,
  FolderKanban,
  Landmark,
  ListChecks,
  Sparkles,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Donut, TrendChart, BarList, Columns } from "../charts";
import { compactMoney, money, monthLabel, shortDate, todayIso } from "../format";
import { Button, Card, Empty, Loading, Progress, StatusBadge } from "../ui";

const iconFor = (kind: string) => {
  if (kind.startsWith("client")) return <UserPlus size={13} />;
  if (kind.startsWith("payment") || kind.startsWith("income")) return <CircleDollarSign size={13} />;
  if (kind.startsWith("expense")) return <Wallet size={13} />;
  if (kind.startsWith("project")) return <FolderKanban size={13} />;
  return <FileText size={13} />;
};

export default function Dashboard() {
  const query = trpc.business.dashboard.useQuery();
  const session = trpc.business.session.useQuery();

  if (query.isLoading) return <Loading label="Loading your business overview" />;
  if (query.error) {
    return (
      <Empty
        icon={<TrendingUp size={18} />}
        title="Dashboard unavailable"
        description={query.error.message}
        action={<Button onClick={() => void query.refetch()}>Try again</Button>}
      />
    );
  }
  if (!query.data) return <Loading />;

  const data = query.data;
  const finance = data.finance;
  const margin = finance && finance.revenueMinor > 0 ? Math.round((finance.netMinor / finance.revenueMinor) * 100) : 0;
  const business = data.business;
  const today = todayIso();

  return (
    <>
      <section className="bx-dev-hero" aria-labelledby="workspace-heading">
        <div className="bx-dev-hero-copy">
          <div className="bx-dev-kicker"><span className="bx-live-dot" /> AGENTPLUS / DELIVERY CONTROL <span className="bx-dev-kicker-date">{new Date().toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long" })}</span></div>
          <h1 id="workspace-heading">Make good work<br /><em>move forward.</em></h1>
          <p>One clear view of the work, people and money behind your next release. Built from your live workspace records.</p>
          <div className="bx-dev-hero-actions">
            <Link href="/projects" className="bx-btn bx-btn-orange">Open delivery board <ArrowUpRight size={15} /></Link>
            <Link href="/assistant" className="bx-btn bx-btn-glass"><Sparkles size={14} /> Ask AgentPlus AI</Link>
          </div>
        </div>
        <div className="bx-dev-console" aria-label="Live workspace metrics">
          <div className="bx-console-head"><span><i className="bx-live-dot" /> WORKSPACE SIGNAL</span><small>LIVE DATA</small></div>
          <div className="bx-console-grid">
            <div><small>ACTIVE BUILDS</small><b>{business.activeProjects.toString().padStart(2, "0")}</b><span>projects in motion</span></div>
            <div><small>CLIENTS</small><b>{business.clients.toString().padStart(2, "0")}</b><span>relationships tracked</span></div>
            <div><small>NEW LEADS</small><b>{business.newLeads.toString().padStart(2, "0")}</b><span>ready for follow-up</span></div>
            <div><small>UP NEXT</small><b>{business.pendingProjects.toString().padStart(2, "0")}</b><span>projects to kick off</span></div>
          </div>
          <div className="bx-console-track" aria-hidden="true"><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /></div>
          <div className="bx-console-foot"><span>OPERATIONS, CONNECTED</span><span><i className="bx-live-dot" /> SYNCED</span></div>
        </div>
        <div className="bx-dev-hero-grid" aria-hidden="true" />
      </section>

      {finance ? (
        <>
          <div className="bx-stats">
            <article className="bx-stat">
              <span className="bx-stat-accent green" />
              <div className="bx-stat-label"><CircleDollarSign size={13} /> Total revenue</div>
              <div className="bx-stat-value">{money(finance.revenueMinor)}</div>
              <div className="bx-stat-note"><TrendingUp size={12} /> Cash received, unpaid invoices excluded</div>
            </article>
            <article className="bx-stat">
              <span className="bx-stat-accent blue" />
              <div className="bx-stat-label"><Wallet size={13} /> Total expenses</div>
              <div className="bx-stat-value">{money(finance.expenseMinor)}</div>
              <div className="bx-stat-note"><TrendingDown size={12} /> All recorded business spend</div>
            </article>
            <article className="bx-stat">
              <span className={finance.netMinor >= 0 ? "bx-stat-accent" : "bx-stat-accent red"} />
              <div className="bx-stat-label"><Landmark size={13} /> Net operating result</div>
              <div className="bx-stat-value">{money(finance.netMinor)}</div>
              <div className="bx-stat-note">{finance.revenueMinor > 0 ? `${margin}% margin on received revenue` : "No revenue recorded yet"}</div>
            </article>
            <article className="bx-stat">
              <span className="bx-stat-accent amber" />
              <div className="bx-stat-label"><FileText size={13} /> Outstanding receivables</div>
              <div className="bx-stat-value">{money(finance.outstandingMinor)}</div>
              <div className="bx-stat-note">
                {finance.overdueCount > 0 ? `${finance.overdueCount} invoice${finance.overdueCount === 1 ? "" : "s"} overdue` : "No overdue invoices"}
              </div>
            </article>
          </div>

          <div className="bx-grid bx-grid-2" style={{ marginTop: 14 }}>
            <Card
              className="bx-span-2"
              title="Revenue vs expenses"
              subtitle="Last six months of recorded cash flow"
              actions={<Link href="/reports" className="bx-btn bx-btn-ghost bx-btn-sm">Detailed report <ArrowUpRight size={13} /></Link>}
            >
              {data.hasData.transactions ? (
                <TrendChart
                  points={finance.series.map(point => ({
                    label: monthLabel(point.month),
                    revenue: point.revenue,
                    expenses: point.expenses,
                  }))}
                />
              ) : (
                <Empty
                  icon={<TrendingUp size={18} />}
                  title="No financial activity yet"
                  description="Record your first income or expense and this chart starts tracking the business."
                  action={<Link href="/finance?new=income" className="bx-btn bx-btn-primary">Record income</Link>}
                />
              )}
            </Card>
          </div>

          <div className="bx-grid bx-grid-3" style={{ marginTop: 14 }}>
            <Card title="Expense breakdown" subtitle="Where the money went">
              <Donut data={finance.expenseBreakdown} />
            </Card>
            <Card title="Revenue by service" subtitle="Received income, by catalogue service">
              <BarList data={finance.revenueByService} empty="Link income to a service to see the split." limit={5} />
            </Card>
            <Card title="Client acquisition" subtitle="New client records per month">
              <Columns data={business.acquisition.map(row => ({ label: monthLabel(row.month), value: row.clients }))} label="Client acquisition by month" />
            </Card>
          </div>
        </>
      ) : (
        <div className="bx-stats">
          <article className="bx-stat"><div className="bx-stat-label"><Users size={13} /> Clients</div><div className="bx-stat-value">{business.clients}</div></article>
          <article className="bx-stat"><div className="bx-stat-label"><UserPlus size={13} /> Active clients</div><div className="bx-stat-value">{business.activeClients}</div></article>
          <article className="bx-stat"><div className="bx-stat-label"><FolderKanban size={13} /> Active projects</div><div className="bx-stat-value">{business.activeProjects}</div></article>
          <article className="bx-stat"><div className="bx-stat-label"><ListChecks size={13} /> Completed</div><div className="bx-stat-value">{business.completedProjects}</div></article>
        </div>
      )}

      <div className="bx-stats six" style={{ marginTop: 14 }}>
        <article className="bx-stat"><div className="bx-stat-label"><Users size={13} /> Total clients</div><div className="bx-stat-value">{business.clients}</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><UserPlus size={13} /> Active clients</div><div className="bx-stat-value">{business.activeClients}</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><Sparkles size={13} /> New leads</div><div className="bx-stat-value">{business.newLeads}</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><FolderKanban size={13} /> Active projects</div><div className="bx-stat-value">{business.activeProjects}</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><CalendarClock size={13} /> Pending projects</div><div className="bx-stat-value">{business.pendingProjects}</div></article>
        <article className="bx-stat"><div className="bx-stat-label"><ListChecks size={13} /> Completed</div><div className="bx-stat-value">{business.completedProjects}</div></article>
      </div>

      <div className="bx-grid bx-grid-3" style={{ marginTop: 14 }}>
        <Card title="Activity" subtitle="Latest changes across the workspace" className="bx-span-2">
          {data.activity.length === 0 ? (
            <Empty
              icon={<ListChecks size={18} />}
              title="Nothing recorded yet"
              description="Adding a client, payment or project creates the first entry in this feed."
            />
          ) : (
            <ul className="bx-feed">
              {data.activity.map(item => (
                <li key={item.id}>
                  <span className="bx-feed-icon">{iconFor(item.kind)}</span>
                  <div>
                    <b>{item.summary}</b>
                    <small>{shortDate(item.createdAt.toISOString().slice(0, 10))} · {item.kind.replace(/\./g, " · ")}</small>
                  </div>
                  {item.amountMinor ? <span style={{ marginLeft: "auto", fontSize: 12, fontWeight: 600 }}>{compactMoney(item.amountMinor)}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Upcoming deadlines" subtitle="Next five active projects">
            {business.deadlines.length === 0 ? (
              <Empty icon={<CalendarClock size={18} />} title="No deadlines set" description="Add a deadline to a project to track it here." />
            ) : (
              business.deadlines.map(project => (
                <div className="bx-deadline" key={project.id}>
                  <CalendarClock size={15} style={{ color: project.overdue ? "var(--bx-red)" : "var(--bx-faint)" }} />
                  <div>
                    <b>{project.name}</b>
                    <small>{project.overdue ? "Overdue · due " : "Due "}{shortDate(project.deadline)}</small>
                  </div>
                  <StatusBadge status={project.status} label={project.status.replace(/_/g, " ")} />
                </div>
              ))
            )}
          </Card>

          <Card title="Delivery health" subtitle="Share of projects still moving">
            {business.totalProjects === 0 ? (
              <p className="bx-muted">No projects yet — create one to start tracking delivery.</p>
            ) : (
              <>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 7 }}>
                  <span className="bx-muted">Completed</span>
                  <b>{Math.round((business.completedProjects / business.totalProjects) * 100)}%</b>
                </div>
                <Progress value={Math.round((business.completedProjects / business.totalProjects) * 100)} />
                <div style={{ display: "flex", gap: 16, marginTop: 14, fontSize: 11.5 }}>
                  <span className="bx-muted"><b style={{ color: "var(--bx-ink)" }}>{business.activeProjects}</b> active</span>
                  <span className="bx-muted"><b style={{ color: "var(--bx-ink)" }}>{business.pendingProjects}</b> pending</span>
                  <span className="bx-muted"><b style={{ color: "var(--bx-ink)" }}>{business.completedProjects}</b> done</span>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>

      {session.data && !data.hasData.clients && (
        <Card className="bx-card" title="Get AgentPlus working for you" subtitle="Three steps to a live operating picture" >
          <div className="bx-grid bx-grid-3">
            {[
              { title: "Add your clients", copy: "Leads, prospects and active accounts in one CRM.", href: "/clients?new=1", cta: "Add client" },
              { title: "Set your prices", copy: "Edit the service catalogue so every quote is accurate.", href: "/services", cta: "Open services" },
              { title: "Record the first payment", copy: "Income and expenses drive every report.", href: "/finance?new=income", cta: "Record income" },
            ].map(step => (
              <div key={step.title} style={{ border: "1px solid var(--bx-line)", borderRadius: 10, padding: 14 }}>
                <b style={{ fontSize: 12.5 }}>{step.title}</b>
                <p className="bx-muted" style={{ margin: "5px 0 10px" }}>{step.copy}</p>
                <Link href={step.href} className="bx-btn bx-btn-subtle bx-btn-sm">{step.cta}</Link>
              </div>
            ))}
          </div>
        </Card>
      )}

      <p className="bx-muted" style={{ marginTop: 16, fontSize: 11 }}>
        Snapshot generated {new Date().toLocaleTimeString("en-SG", { hour: "2-digit", minute: "2-digit" })} · {today}
      </p>
    </>
  );
}
