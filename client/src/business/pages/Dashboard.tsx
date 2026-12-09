import { useState } from "react";
import { Link } from "wouter";
import {
  ArrowUpRight,
  Clock3,
  CalendarClock,
  CircleDollarSign,
  FileText,
  FolderKanban,
  Landmark,
  ListChecks,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Donut, TrendChart, BarList, Columns } from "../charts";
import { DOCUMENT_CURRENCIES, compactMoney, money, moneyEach, moneyIn, monthLabel, shortDate, todayIso } from "../format";
import { Button, Card, Empty, Field, Input, Loading, Modal, Progress, Select, StatusBadge } from "../ui";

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
  const utils = trpc.useUtils();
  const [revenueOpen, setRevenueOpen] = useState(false);
  const [revenueDraft, setRevenueDraft] = useState({ amount: "", currency: "USD" as "USD" | "KES", asOf: todayIso(), note: "" });
  const saveRevenue = trpc.business.revenue.update.useMutation({
    onSuccess: async () => {
      toast.success("Company revenue updated");
      setRevenueOpen(false);
      await Promise.all([utils.business.dashboard.invalidate(), utils.business.admin.overview.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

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
  const revenueRow = finance?.revenueByCurrency.find(row => row.currency === finance.currency);
  const netRow = finance?.netByCurrency.find(row => row.currency === finance.currency);
  const margin =
    revenueRow && revenueRow.amountMinor > 0 ? Math.round(((netRow?.amountMinor ?? 0) / revenueRow.amountMinor) * 100) : 0;
  const business = data.business;
  const today = todayIso();

  return (
    <>
      <section className="bx-dev-hero" aria-labelledby="workspace-heading">
        <div className="bx-dev-hero-copy">
          <div className="bx-dev-kicker"><span className="bx-live-dot" /> AGENTPLUS / OPERATIONS REGISTER <span className="bx-dev-kicker-date">{new Date().toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long" })}</span></div>
          <h1 id="workspace-heading">Make good work<br /><em>move forward.</em></h1>
          <p>One clear view of the work, people and money behind your next release. Built from your live workspace records.</p>
          <div className="bx-dev-hero-actions">
            <Link href="/projects" className="bx-btn bx-btn-orange">Open delivery board <ArrowUpRight size={15} /></Link>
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
              <div className="bx-stat-value">{moneyEach(finance.revenueByCurrency, row => row.amountMinor)}</div>
              <div className="bx-stat-note"><TrendingUp size={12} /> Cash received, unpaid invoices excluded</div>
            </article>
            <article className="bx-stat">
              <span className="bx-stat-accent blue" />
              <div className="bx-stat-label"><Wallet size={13} /> Total expenses</div>
              <div className="bx-stat-value">{moneyEach(finance.expenseByCurrency, row => row.amountMinor)}</div>
              <div className="bx-stat-note"><TrendingDown size={12} /> All recorded business spend</div>
            </article>
            <article className="bx-stat">
              <span className={(netRow?.amountMinor ?? 0) >= 0 ? "bx-stat-accent" : "bx-stat-accent red"} />
              <div className="bx-stat-label"><Landmark size={13} /> Net operating result</div>
              <div className="bx-stat-value">{moneyEach(finance.netByCurrency, row => row.amountMinor)}</div>
              <div className="bx-stat-note">{revenueRow && revenueRow.amountMinor > 0 ? `${margin}% margin on received revenue` : "No revenue recorded yet"}</div>
            </article>
            <article className="bx-stat">
              <span className="bx-stat-accent amber" />
              <div className="bx-stat-label"><FileText size={13} /> Outstanding receivables</div>
              <div className="bx-stat-value">{moneyEach(finance.outstandingByCurrency, row => row.amountMinor)}</div>
              <div className="bx-stat-note">
                {finance.overdueCount > 0 ? `${finance.overdueCount} invoice${finance.overdueCount === 1 ? "" : "s"} overdue` : "No overdue invoices"}
              </div>
            </article>
          </div>

          {data.companyRevenue && (
            <Card
              title="Company revenue"
              subtitle="The current revenue figure you report for the company. It is separate from the received payments above."
              actions={
                <Button
                  size="sm"
                  icon={<CircleDollarSign size={13} />}
                  onClick={() => {
                    const figures = query.data?.companyRevenue;
                    setRevenueDraft({
                      amount: figures && figures.amountMinor > 0 ? (figures.amountMinor / 100).toFixed(2) : "",
                      currency: figures?.currency === "KES" ? "KES" : "USD",
                      asOf: figures?.asOf ?? todayIso(),
                      note: figures?.note ?? "",
                    });
                    setRevenueOpen(true);
                  }}
                >
                  Update figure
                </Button>
              }
            >
              <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
                <b style={{ fontSize: 26 }}>{moneyIn(data.companyRevenue.amountMinor, data.companyRevenue.currency)}</b>
                <span className="bx-muted">as of {shortDate(data.companyRevenue.asOf)}</span>
              </div>
              {data.companyRevenue.note && <p className="bx-muted" style={{ marginTop: 6 }}>{data.companyRevenue.note}</p>}
            </Card>
          )}

          <div className="bx-grid bx-grid-2" style={{ marginTop: 14 }}>
            <Card
              className="bx-span-2"
              title="Revenue vs expenses"
              subtitle={`Last six months of recorded cash flow in ${finance.currency}`}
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
            <Card title="Expense breakdown" subtitle={`Where the ${finance.currency} money went`}>
              <Donut data={finance.expenseBreakdown} />
            </Card>
            <Card title="Revenue by service" subtitle={`Received ${finance.currency} income, by catalogue service`}>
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

      {finance && revenueOpen && (
        <Modal
          title="Company revenue"
          subtitle="Enter the current revenue of the company"
          onClose={() => setRevenueOpen(false)}
          footer={
            <>
              <Button onClick={() => setRevenueOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                loading={saveRevenue.isPending}
                disabled={!revenueDraft.amount || Number(revenueDraft.amount) <= 0 || !revenueDraft.asOf}
                onClick={() =>
                  saveRevenue.mutate({
                    amountMinor: Math.round(Number(revenueDraft.amount) * 100),
                    currency: revenueDraft.currency,
                    asOf: revenueDraft.asOf,
                    note: revenueDraft.note.trim() || null,
                  })
                }
              >
                Save figure
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label={`Amount (${revenueDraft.currency}) *`}>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={revenueDraft.amount}
                onChange={event => setRevenueDraft({ ...revenueDraft, amount: event.target.value })}
                placeholder="0.00"
              />
            </Field>
            <Field label="Currency" hint="Amounts are not converted">
              <Select
                value={revenueDraft.currency}
                onChange={event => setRevenueDraft({ ...revenueDraft, currency: event.target.value as "USD" | "KES" })}
              >
                {DOCUMENT_CURRENCIES.map(currency => <option key={currency.value} value={currency.value}>{currency.label}</option>)}
              </Select>
            </Field>
            <Field label="As of *"><Input type="date" value={revenueDraft.asOf} onChange={event => setRevenueDraft({ ...revenueDraft, asOf: event.target.value })} /></Field>
            <Field label="Note" className="full">
              <Input
                value={revenueDraft.note}
                maxLength={200}
                placeholder="What the figure covers, e.g. all revenue since January"
                onChange={event => setRevenueDraft({ ...revenueDraft, note: event.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}

      <p className="bx-muted" style={{ marginTop: 16, fontSize: 11 }}>
        Figures as of {new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} · {today}
      </p>
    </>
  );
}
