import { useState } from "react";
import { Link } from "wouter";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  FileText,
  FolderKanban,
  Landmark,
  ListChecks,
  RefreshCw,
  TrendingDown,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
  WifiOff,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Donut, TrendChart, BarList, Columns } from "../charts";
import { DOCUMENT_CURRENCIES, compactMoney, moneyEach, moneyIn, monthLabel, relativeTime, shortDate, todayIso } from "../format";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, Progress, Select } from "../ui";

const iconFor = (kind: string) => {
  if (kind.startsWith("client")) return <UserPlus size={13} />;
  if (kind.startsWith("payment") || kind.startsWith("income")) return <CircleDollarSign size={13} />;
  if (kind.startsWith("expense")) return <Wallet size={13} />;
  if (kind.startsWith("project")) return <FolderKanban size={13} />;
  if (kind.startsWith("attendance")) return <Clock3 size={13} />;
  return <FileText size={13} />;
};

const ALERT_TONE = { critical: "red", warning: "amber", info: "blue" } as const;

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

  if (query.isLoading) return <Loading label="Loading your command centre" />;
  if (query.error) {
    return (
      <Empty
        icon={<TrendingUp size={18} />}
        title="Command centre unavailable"
        description={query.error.message}
        action={<Button onClick={() => void query.refetch()}>Try again</Button>}
      />
    );
  }
  if (!query.data) return <Loading />;

  const data = query.data;
  const finance = data.finance;
  const business = data.business;
  const infrastructure = data.infrastructure;
  const insights = data.insights;
  const alerts = data.alerts;
  const revenueRow = finance?.revenueByCurrency.find(row => row.currency === finance.currency);
  const netRow = finance?.netByCurrency.find(row => row.currency === finance.currency);
  const margin =
    revenueRow && revenueRow.amountMinor > 0 ? Math.round(((netRow?.amountMinor ?? 0) / revenueRow.amountMinor) * 100) : 0;
  const today = todayIso();
  const criticalAlerts = alerts.filter(alert => alert.severity === "critical").length;

  return (
    <>
      <section className="bx-dev-hero" aria-labelledby="workspace-heading">
        <div className="bx-dev-kicker">
          <span className="bx-live-dot" /> AGENTPLUS / COMMAND CENTRE
          <span className="bx-dev-kicker-date">
            {new Date().toLocaleDateString("en-KE", { weekday: "long", day: "numeric", month: "long" })}
          </span>
        </div>
        <div className="bx-dev-hero-copy">
          <h1 id="workspace-heading">
            The business,
            <br />
            <em>at a glance.</em>
          </h1>
          <p>Money, delivery and system health in one view. Every figure comes from your saved records.</p>
          <div className="bx-dev-hero-actions">
            <Link href="/projects" className="bx-btn bx-btn-orange">
              Open delivery board <ArrowUpRight size={15} />
            </Link>
            {finance && (
              <Link href="/finance?new=income" className="bx-btn bx-btn-glass">
                Record income
              </Link>
            )}
          </div>
        </div>
        <div className="bx-dev-console" aria-label="Live workspace figures">
          <div className="bx-console-grid">
            <div>
              <small>{finance ? "REVENUE RECEIVED" : "CLIENTS"}</small>
              <b>{finance ? moneyEach(finance.revenueByCurrency, row => row.amountMinor) : business.clients}</b>
              <span>{finance ? "cash received" : "relationships tracked"}</span>
            </div>
            <div>
              <small>{finance ? "OUTSTANDING" : "ACTIVE CLIENTS"}</small>
              <b>{finance ? moneyEach(finance.outstandingByCurrency, row => row.amountMinor) : business.activeClients}</b>
              <span>{finance ? `${finance.overdueCount} overdue invoice${finance.overdueCount === 1 ? "" : "s"}` : "current accounts"}</span>
            </div>
            <div>
              <small>ACTIVE BUILDS</small>
              <b>{business.activeProjects.toString().padStart(2, "0")}</b>
              <span>{business.pendingProjects} waiting to start</span>
            </div>
            <div>
              <small>NEEDS ATTENTION</small>
              <b>{alerts.length.toString().padStart(2, "0")}</b>
              <span>{criticalAlerts > 0 ? `${criticalAlerts} critical` : "no critical items"}</span>
            </div>
          </div>
        </div>
      </section>

      {alerts.length > 0 && (
        <Card
          title="Needs attention"
          subtitle={`${alerts.length} item${alerts.length === 1 ? "" : "s"} found in your records`}
          actions={
            <Link href="/monitor" className="bx-btn bx-btn-ghost bx-btn-sm">
              Open monitor <ArrowUpRight size={13} />
            </Link>
          }
        >
          <ul className="bx-feed">
            {alerts.slice(0, 6).map(alert => (
              <li key={alert.id}>
                <span className="bx-feed-icon">
                  <AlertTriangle size={13} />
                </span>
                <div style={{ flex: 1 }}>
                  <b>{alert.title}</b>
                  <small>{alert.detail}</small>
                </div>
                <Badge tone={ALERT_TONE[alert.severity]}>{alert.severity}</Badge>
                <Link href={alert.link} className="bx-btn bx-btn-ghost bx-btn-sm">
                  Open
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {finance ? (
        <div className="bx-stats" style={{ marginTop: 14 }}>
          <article className="bx-stat">
            <span className="bx-stat-accent green" />
            <div className="bx-stat-label">
              <CircleDollarSign size={13} /> Total revenue
            </div>
            <div className="bx-stat-value">{moneyEach(finance.revenueByCurrency, row => row.amountMinor)}</div>
            <div className="bx-stat-note">
              <TrendingUp size={12} /> Cash received, unpaid invoices excluded
            </div>
          </article>
          <article className="bx-stat">
            <span className="bx-stat-accent blue" />
            <div className="bx-stat-label">
              <Wallet size={13} /> Total expenses
            </div>
            <div className="bx-stat-value">{moneyEach(finance.expenseByCurrency, row => row.amountMinor)}</div>
            <div className="bx-stat-note">
              <TrendingDown size={12} /> All recorded business spend
            </div>
          </article>
          <article className="bx-stat">
            <span className={(netRow?.amountMinor ?? 0) >= 0 ? "bx-stat-accent" : "bx-stat-accent red"} />
            <div className="bx-stat-label">
              <Landmark size={13} /> Net operating result
            </div>
            <div className="bx-stat-value">{moneyEach(finance.netByCurrency, row => row.amountMinor)}</div>
            <div className="bx-stat-note">{revenueRow && revenueRow.amountMinor > 0 ? `${margin}% margin on received revenue` : "No revenue recorded yet"}</div>
          </article>
          <article className="bx-stat">
            <span className="bx-stat-accent amber" />
            <div className="bx-stat-label">
              <FileText size={13} /> Outstanding receivables
            </div>
            <div className="bx-stat-value">{moneyEach(finance.outstandingByCurrency, row => row.amountMinor)}</div>
            <div className="bx-stat-note">
              {finance.overdueCount > 0
                ? `${finance.overdueCount} invoice${finance.overdueCount === 1 ? "" : "s"} overdue`
                : "No overdue invoices"}
            </div>
          </article>
        </div>
      ) : (
        <div className="bx-stats" style={{ marginTop: 14 }}>
          <article className="bx-stat">
            <div className="bx-stat-label">
              <Users size={13} /> Clients
            </div>
            <div className="bx-stat-value">{business.clients}</div>
            <div className="bx-stat-note">{business.newLeads} leads and prospects</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label">
              <UserPlus size={13} /> Active clients
            </div>
            <div className="bx-stat-value">{business.activeClients}</div>
            <div className="bx-stat-note">Current accounts</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label">
              <FolderKanban size={13} /> Active projects
            </div>
            <div className="bx-stat-value">{business.activeProjects}</div>
            <div className="bx-stat-note">{business.pendingProjects} waiting to start</div>
          </article>
          <article className="bx-stat">
            <div className="bx-stat-label">
              <ListChecks size={13} /> Completed
            </div>
            <div className="bx-stat-value">{business.completedProjects}</div>
            <div className="bx-stat-note">Delivered and closed</div>
          </article>
        </div>
      )}

      <div className="bx-grid bx-grid-2" style={{ marginTop: 14 }}>
        <Card
          title="Business performance"
          subtitle={finance ? `Recorded cash flow in ${finance.currency}, last six months` : "Recorded activity"}
          actions={
            finance ? (
              <Link href="/reports" className="bx-btn bx-btn-ghost bx-btn-sm">
                Detailed report <ArrowUpRight size={13} />
              </Link>
            ) : undefined
          }
        >
          {finance && data.hasData.transactions ? (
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
              title={finance ? "No financial activity yet" : "Finance is not part of your access"}
              description={
                finance
                  ? "Record your first income or expense and this chart starts tracking the business."
                  : "Ask an owner or admin for finance access to see revenue and spending here."
              }
              action={finance ? <Link href="/finance?new=income" className="bx-btn bx-btn-primary">Record income</Link> : undefined}
            />
          )}
        </Card>

        <Card
          title="Infrastructure health"
          subtitle="Server checks from the project monitor"
          actions={
            <Link href="/monitor" className="bx-btn bx-btn-ghost bx-btn-sm">
              Open monitor <ArrowUpRight size={13} />
            </Link>
          }
        >
          {infrastructure.tracked === 0 ? (
            <Empty
              icon={<Activity size={18} />}
              title="No projects monitored"
              description="Add the sites you run so their health appears here."
              action={<Link href="/monitor" className="bx-btn bx-btn-sm">Add a project</Link>}
            />
          ) : (
            <>
              <ul className="bx-simple-list">
                <li>
                  <span>
                    <FolderKanban size={13} /> Projects tracked
                  </span>
                  <b>{infrastructure.tracked}</b>
                </li>
                <li>
                  <span>
                    <CheckCircle2 size={13} /> Operational
                  </span>
                  <b style={{ color: "var(--bx-green)" }}>{infrastructure.up}</b>
                </li>
                <li>
                  <span>
                    <AlertTriangle size={13} /> Needs attention
                  </span>
                  <b style={{ color: infrastructure.attention.length > 0 ? "var(--bx-red)" : undefined }}>
                    {infrastructure.attention.length}
                  </b>
                </li>
                <li>
                  <span>
                    <Clock3 size={13} /> Average response
                  </span>
                  <b>{infrastructure.avgLatencyMs === null ? "—" : `${infrastructure.avgLatencyMs} ms`}</b>
                </li>
                <li>
                  <span>
                    <RefreshCw size={13} /> Last check
                  </span>
                  <b>{relativeTime(infrastructure.lastCheckedAt) || "—"}</b>
                </li>
              </ul>

              {infrastructure.attention.length > 0 && (
                <div style={{ marginTop: 10 }}>
                  {infrastructure.attention.slice(0, 3).map(row => (
                    <div className="bx-deadline" key={row.id}>
                      <AlertTriangle size={14} style={{ color: "var(--bx-red)" }} />
                      <div>
                        <b>{row.name}</b>
                        <small>{row.reason}</small>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {infrastructure.deployments.length > 0 ? (
                <div style={{ marginTop: 10 }}>
                  {infrastructure.deployments.slice(0, 3).map(row => (
                    <div className="bx-deadline" key={row.monitorId}>
                      <Activity
                        size={14}
                        style={{ color: row.state === "ERROR" ? "var(--bx-red)" : "var(--bx-green)" }}
                      />
                      <div>
                        <b>{row.name} · {row.state}</b>
                        <small>
                          {row.commit ? `${row.commit} · ` : ""}
                          read {relativeTime(row.capturedAt)}
                        </small>
                      </div>
                      <Link href={`/monitor/${row.monitorId}`} className="bx-btn bx-btn-ghost bx-btn-sm">
                        Open
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="bx-hint">
                  <WifiOff size={12} /> <Link href="/integrations">Connect Vercel</Link> to show deployment status here. CPU and
                  function errors are not on Vercel's public API.
                </p>
              )}
            </>
          )}
        </Card>
      </div>

      <div className="bx-grid bx-grid-2" style={{ marginTop: 14 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <Card title="Activity" subtitle="Latest changes across the workspace">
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
                      <small>
                        {shortDate(item.createdAt.toISOString().slice(0, 10))} · {item.kind.replace(/\./g, " · ")}
                      </small>
                    </div>
                    {item.amountMinor ? (
                      <span style={{ marginLeft: "auto", fontSize: 12, fontWeight: 600 }}>{compactMoney(item.amountMinor)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card
            title="Upcoming deadlines"
            subtitle="Projects due in the next two weeks"
            actions={
              <Link href="/projects" className="bx-btn bx-btn-ghost bx-btn-sm">
                All projects <ArrowUpRight size={13} />
              </Link>
            }
          >
            {insights.dueSoon.length === 0 ? (
              <Empty icon={<CalendarClock size={18} />} title="Nothing due soon" description="No active project has a deadline in the next 14 days." />
            ) : (
              insights.dueSoon.map(project => (
                <div className="bx-deadline" key={project.id}>
                  <CalendarClock size={15} style={{ color: project.days <= 2 ? "var(--bx-red)" : "var(--bx-faint)" }} />
                  <div>
                    <b>{project.name}</b>
                    <small>
                      {project.days === 0 ? "Due today" : `Due in ${project.days} day${project.days === 1 ? "" : "s"}`} ·{" "}
                      {shortDate(project.deadline)}
                    </small>
                  </div>
                  <Link href={`/projects/${project.id}`} className="bx-btn bx-btn-ghost bx-btn-sm">
                    Open
                  </Link>
                </div>
              ))
            )}
          </Card>
        </div>

        <Card title="Business intelligence" subtitle="Read from your own records, never estimated">
          <div className="bx-section-head">
            <h3>Largest outstanding balances</h3>
            <span>Unpaid invoices</span>
          </div>
          {insights.topOutstanding.length === 0 ? (
            <p className="bx-muted">{finance ? "No unpaid invoices." : "Finance figures are outside your access."}</p>
          ) : (
            <ul className="bx-simple-list">
              {insights.topOutstanding.map(row => (
                <li key={`${row.clientId}-${row.currency}`}>
                  <span>
                    <Link href={`/clients/${row.clientId}`} className="bx-link">
                      {row.name}
                    </Link>
                  </span>
                  <b>{moneyIn(row.amountMinor, row.currency)}</b>
                </li>
              ))}
            </ul>
          )}

          <div className="bx-divider" />

          <div className="bx-section-head">
            <h3>Spending this month</h3>
            <span>{insights.expenseChange ? insights.expenseChange.currency : ""}</span>
          </div>
          {insights.expenseChange ? (
            <p className="bx-muted" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {insights.expenseChange.percent === null ? null : insights.expenseChange.percent >= 0 ? (
                <TrendingUp size={13} style={{ color: "var(--bx-amber)" }} />
              ) : (
                <TrendingDown size={13} style={{ color: "var(--bx-green)" }} />
              )}
              {moneyIn(insights.expenseChange.currentMinor, insights.expenseChange.currency)} this month
              {insights.expenseChange.percent === null
                ? " · no spend last month"
                : ` · ${insights.expenseChange.percent >= 0 ? "up" : "down"} ${Math.abs(insights.expenseChange.percent)}% on last month`}
            </p>
          ) : (
            <p className="bx-muted">{finance ? "No expense history yet." : "Finance figures are outside your access."}</p>
          )}

          <div className="bx-divider" />

          <div className="bx-section-head">
            <h3>Delivery health</h3>
            <span>
              {business.completedProjects} of {business.totalProjects} complete
            </span>
          </div>
          {business.totalProjects === 0 ? (
            <p className="bx-muted">No projects yet — create one to start tracking delivery.</p>
          ) : (
            <>
              <Progress value={Math.round((business.completedProjects / business.totalProjects) * 100)} />
              <div style={{ display: "flex", gap: 16, marginTop: 12, fontSize: 11.5 }}>
                <span className="bx-muted">
                  <b style={{ color: "var(--bx-ink)" }}>{business.activeProjects}</b> active
                </span>
                <span className="bx-muted">
                  <b style={{ color: "var(--bx-ink)" }}>{business.pendingProjects}</b> pending
                </span>
                <span className="bx-muted">
                  <b style={{ color: "var(--bx-ink)" }}>{business.completedProjects}</b> done
                </span>
              </div>
            </>
          )}
        </Card>
      </div>

      {finance && (
        <div className="bx-grid bx-grid-3" style={{ marginTop: 14 }}>
          <Card title="Expense breakdown" subtitle={`Where the ${finance.currency} money went`}>
            <Donut data={finance.expenseBreakdown} />
          </Card>
          <Card title="Revenue by service" subtitle={`Received ${finance.currency} income, by catalogue service`}>
            <BarList data={finance.revenueByService} empty="Link income to a service to see the split." limit={5} />
          </Card>
          <Card title="Client acquisition" subtitle="New client records per month">
            <Columns
              data={business.acquisition.map(row => ({ label: monthLabel(row.month), value: row.clients }))}
              label="Client acquisition by month"
            />
          </Card>
        </div>
      )}

      {data.companyRevenue && (
        <Card
          className="bx-mt"
          title="Company revenue"
          subtitle="The figure you report for the company. It is separate from received payments."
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
          {data.companyRevenue.note && (
            <p className="bx-muted" style={{ marginTop: 6 }}>
              {data.companyRevenue.note}
            </p>
          )}
        </Card>
      )}

      {session.data && !data.hasData.clients && (
        <Card className="bx-mt" title="Get AgentPlus working for you" subtitle="Three steps to a live operating picture">
          <div className="bx-grid bx-grid-3">
            {[
              { title: "Add your clients", copy: "Leads, prospects and active accounts in one CRM.", href: "/clients?new=1", cta: "Add client" },
              { title: "Set your prices", copy: "Edit the service catalogue so every quote is accurate.", href: "/services", cta: "Open services" },
              { title: "Record the first payment", copy: "Income and expenses drive every report.", href: "/finance?new=income", cta: "Record income" },
            ].map(step => (
              <div key={step.title} style={{ border: "1px solid var(--bx-line)", borderRadius: 10, padding: 14 }}>
                <b style={{ fontSize: 12.5 }}>{step.title}</b>
                <p className="bx-muted" style={{ margin: "5px 0 10px" }}>
                  {step.copy}
                </p>
                <Link href={step.href} className="bx-btn bx-btn-subtle bx-btn-sm">
                  {step.cta}
                </Link>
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
                {DOCUMENT_CURRENCIES.map(currency => (
                  <option key={currency.value} value={currency.value}>
                    {currency.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="As of *">
              <Input type="date" value={revenueDraft.asOf} onChange={event => setRevenueDraft({ ...revenueDraft, asOf: event.target.value })} />
            </Field>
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
