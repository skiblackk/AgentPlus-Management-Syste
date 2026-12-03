import { useMemo, useState } from "react";
import { Download, FileBarChart, Printer } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { BarList, Donut, TrendChart } from "../charts";
import { downloadCsv, money, moneyEach, moneyIn, monthStartIso, shortDate, todayIso, yearStartIso } from "../format";
import { ActionMenu, Button, Card, Empty, Input, Loading, PageHeader, Select, StatusBadge } from "../ui";

const REPORT_PERIODS = [
  { value: "daily", label: "Daily — today" },
  { value: "weekly", label: "Weekly — last 7 days" },
  { value: "monthly", label: "Monthly — this month" },
  { value: "quarterly", label: "Quarterly — this quarter" },
  { value: "annual", label: "Annual — this year" },
  { value: "custom", label: "Custom range" },
] as const;

const rangeFor = (period: string, custom: { from: string; to: string }) => {
  const today = todayIso();
  const [year, month] = today.split("-").map(Number);
  if (period === "daily") return { from: today, to: today };
  if (period === "weekly") {
    const start = new Date(`${today}T00:00:00`);
    start.setDate(start.getDate() - 6);
    return { from: start.toISOString().slice(0, 10), to: today };
  }
  if (period === "monthly") return { from: monthStartIso(), to: today };
  if (period === "quarterly") {
    const quarterStart = Math.floor((month - 1) / 3) * 3 + 1;
    return { from: `${year}-${String(quarterStart).padStart(2, "0")}-01`, to: today };
  }
  if (period === "annual") return { from: yearStartIso(), to: today };
  return custom;
};

export default function Reports() {
  const today = todayIso();
  const [period, setPeriod] = useState<(typeof REPORT_PERIODS)[number]["value"]>("monthly");
  const [custom, setCustom] = useState({ from: monthStartIso(), to: today });
  const range = useMemo(() => rangeFor(period, custom), [period, custom]);
  const query = trpc.business.reports.useQuery(range);
  const session = trpc.business.session.useQuery();
  const workspace = session.data?.workspace;
  const periodLabel = REPORT_PERIODS.find(option => option.value === period)?.label.split(" — ")[0] ?? "Custom range";

  const exportCsv = () => {
    if (!query.data) return;
    const data = query.data;
    const rows: (string | number | null)[][] = [
      ["AgentPlus business report"],
      ["Period", `${data.range.from} to ${data.range.to}`],
      [],
      ["Summary"],
      ...data.totals.revenueByCurrency.map(row => [`Revenue received (${row.currency})`, (row.amountMinor / 100).toFixed(2)]),
      ...data.totals.expenseByCurrency.map(row => [`Expenses (${row.currency})`, (row.amountMinor / 100).toFixed(2)]),
      ...data.totals.netByCurrency.map(row => [`Net result (${row.currency})`, (row.amountMinor / 100).toFixed(2)]),
      ["Income transactions", data.totals.incomeCount],
      ["Expense transactions", data.totals.expenseCount],
      [],
      ["Expenses by category", `Amount (${data.totals.currency})`],
      ...data.expenseByCategory.map(row => [row.name, (row.value / 100).toFixed(2)]),
      [],
      ["Revenue by service", `Amount (${data.totals.currency})`],
      ...data.revenueByService.map(row => [row.name, (row.value / 100).toFixed(2)]),
      [],
      ["Daily cash flow", `Revenue (${data.totals.currency})`, `Expenses (${data.totals.currency})`],
      ...data.daily.map(row => [row.date, (row.revenue / 100).toFixed(2), (row.expenses / 100).toFixed(2)]),
      [],
      ["Outstanding invoices", "Client", "Due", "Currency", "Total", "Paid", "Balance", "Overdue"],
      ...data.outstanding.map(row => [row.number, row.clientName, row.dueDate ?? "", row.currency, (row.totalMinor / 100).toFixed(2), (row.paidMinor / 100).toFixed(2), (row.balanceMinor / 100).toFixed(2), row.overdue ? "yes" : "no"]),
      [],
      ["Project profitability", "Client", "Status", "Budget (USD)", "Received (USD)", "Expenses (USD)", "Margin (USD)"],
      ...data.projectProfitability.map(row => [row.code, row.clientName, row.status, (row.budgetMinor / 100).toFixed(2), (row.receivedMinor / 100).toFixed(2), (row.expenseMinor / 100).toFixed(2), (row.marginMinor / 100).toFixed(2)]),
      [],
      ["Transactions"],
      ["Date", "Type", "Description", "Client", "Service", "Status", "Currency", "Amount"],
      ...data.transactions.map(tx => [tx.occurredOn, tx.kind, tx.description ?? "", tx.clientName ?? "", tx.serviceName ?? "", tx.status, tx.currency, (tx.amountMinor / 100).toFixed(2)]),
      [],
      ["New clients"],
      ["Client ID", "Name", "Category", "Added"],
      ...data.acquisitions.map(row => [row.code, row.name, row.type, row.createdAt]),
    ];
    downloadCsv(`agentplus-report-${range.from}-to-${range.to}.csv`, rows);
    toast.success("Report exported");
  };

  if (query.isLoading) return <Loading label="Calculating report from recorded transactions" />;
  if (query.error) {
    return <Empty icon={<FileBarChart size={18} />} title="Report unavailable" description={query.error.message} action={<Button onClick={() => void query.refetch()}>Try again</Button>} />;
  }
  if (!query.data) return null;

  const data = query.data;
  const revenueRow = data.totals.revenueByCurrency.find(row => row.currency === data.totals.currency);
  const netRow = data.totals.netByCurrency.find(row => row.currency === data.totals.currency);
  const margin =
    revenueRow && revenueRow.amountMinor > 0 ? Math.round(((netRow?.amountMinor ?? 0) / revenueRow.amountMinor) * 100) : 0;

  return (
    <>
      <div className="bx-print-doc">
        <div className="bx-print-brand">
          {workspace?.logoUrl ? (
            <img src={workspace.logoUrl} alt={`${workspace.name} logo`} />
          ) : (
            <span className="bx-print-brand-mark">{(workspace?.name || "A")[0].toUpperCase()}</span>
          )}
          <b>{workspace?.name || "AgentPlus"}</b>
          <span>Generated {new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
        </div>
        <h2>Business report</h2>
        <p>{periodLabel} · {shortDate(range.from)} – {shortDate(range.to)} · charts and splits in {data.totals.currency}, totals per currency</p>
      </div>

      <PageHeader
        eyebrow="Reporting"
        title="Business reports"
        description="Every figure below is computed from the transactions, invoices and clients recorded in this workspace."
        actions={
          <>
            <ActionMenu items={[{ label: "Export CSV", icon: <Download size={14} />, onSelect: exportCsv }]} />
            <Button variant="primary" icon={<Printer size={14} />} onClick={() => window.print()}>Print / PDF</Button>
          </>
        }
      />

      <Card flush className="bx-print-hide">
        <div className="bx-toolbar wrap">
          <Select value={period} onChange={event => setPeriod(event.target.value as typeof period)} style={{ width: 230 }}>
            {REPORT_PERIODS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
          {period === "custom" && (
            <div className="bx-range">
              <Input type="date" value={custom.from} onChange={event => setCustom({ ...custom, from: event.target.value })} />
              <span className="bx-muted">to</span>
              <Input type="date" value={custom.to} onChange={event => setCustom({ ...custom, to: event.target.value })} />
            </div>
          )}
          <div className="bx-toolbar-spacer" />
          <span className="bx-muted" style={{ fontSize: 11.5 }}>{shortDate(range.from)} – {shortDate(range.to)}</span>
        </div>
      </Card>

      <div className="bx-stats" style={{ marginTop: 14 }}>
        <article className="bx-stat">
          <span className="bx-stat-accent green" />
          <div className="bx-stat-label">Revenue received</div>
          <div className="bx-stat-value">{moneyEach(data.totals.revenueByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{data.totals.incomeCount} income transactions</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent red" />
          <div className="bx-stat-label">Expenses</div>
          <div className="bx-stat-value">{moneyEach(data.totals.expenseByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{data.totals.expenseCount} expense transactions</div>
        </article>
        <article className="bx-stat">
          <div className="bx-stat-label">Net result</div>
          <div className="bx-stat-value">{moneyEach(data.totals.netByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{revenueRow && revenueRow.amountMinor > 0 ? `${margin}% margin` : "No revenue in period"}</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent amber" />
          <div className="bx-stat-label">Outstanding</div>
          <div className="bx-stat-value">{moneyEach(data.outstandingByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{data.outstanding.filter(row => row.overdue).length} overdue of {data.outstanding.length} open</div>
        </article>
      </div>

      <Card title="Cash flow" subtitle="Daily revenue and expenses in the selected period">
        {data.daily.length === 0 ? (
          <Empty icon={<FileBarChart size={18} />} title="Nothing recorded in this period" description="Pick a wider range or record transactions to build the report." />
        ) : (
          <TrendChart points={data.daily.map(row => ({ label: row.date.slice(5), revenue: row.revenue, expenses: row.expenses }))} />
        )}
      </Card>

      <div className="bx-grid bx-grid-3" style={{ marginTop: 14 }}>
        <Card title="Expenses by category"><Donut data={data.expenseByCategory} /></Card>
        <Card title="Revenue by service"><BarList data={data.revenueByService} empty="Link income transactions to services to see the split." /></Card>
        <Card title="New clients" subtitle={`${data.acquisitions.length} added in period`}>
          {data.acquisitions.length === 0 ? (
            <p className="bx-muted">No new clients were added in this period.</p>
          ) : (
            <ul className="bx-simple-list">
              {data.acquisitions.slice(0, 8).map(client => (
                <li key={client.id}><span>{client.name}</span><StatusBadge status={client.type} /></li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card title="Outstanding payments" subtitle="Unpaid invoice balances across all dates" className="bx-mt" flush>
        {data.outstanding.length === 0 ? (
          <Empty icon={<FileBarChart size={18} />} title="Nothing outstanding" description="Every issued invoice has been paid in full." />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Invoice</th><th>Client</th><th>Due</th><th className="right">Total</th><th className="right">Paid</th><th className="right">Balance</th></tr></thead>
              <tbody>
                {data.outstanding.map(row => (
                  <tr key={row.id}>
                    <td className="strong">{row.number} {row.overdue && <StatusBadge status="overdue" />}</td>
                    <td>{row.clientName}</td>
                    <td className="num">{shortDate(row.dueDate)}</td>
                    <td className="right num">{moneyIn(row.totalMinor, row.currency)}</td>
                    <td className="right num">{moneyIn(row.paidMinor, row.currency)}</td>
                    <td className="right num" style={{ color: "var(--bx-amber)", fontWeight: 600 }}>{moneyIn(row.balanceMinor, row.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Project profitability" subtitle="Received income less direct expenses, per project" className="bx-mt" flush>
        {data.projectProfitability.length === 0 ? (
          <Empty icon={<FileBarChart size={18} />} title="No projects yet" description="Create projects to report on their margins." />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Project</th><th>Client</th><th>Status</th><th className="right">Budget</th><th className="right">Received</th><th className="right">Expenses</th><th className="right">Margin</th></tr></thead>
              <tbody>
                {data.projectProfitability.map(row => (
                  <tr key={row.id}>
                    <td><div className="bx-row-title"><b>{row.name}</b><small>{row.code}</small></div></td>
                    <td>{row.clientName}</td>
                    <td><StatusBadge status={row.status} /></td>
                    <td className="right num">{money(row.budgetMinor)}</td>
                    <td className="right num">{money(row.receivedMinor)}</td>
                    <td className="right num">{money(row.expenseMinor)}</td>
                    <td className="right num" style={{ color: row.marginMinor >= 0 ? "var(--bx-green)" : "var(--bx-red)" }}>{money(row.marginMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Transactions in period" subtitle={`${data.transactions.length} records`} className="bx-mt" flush>
        {data.transactions.length === 0 ? (
          <Empty icon={<FileBarChart size={18} />} title="No transactions in period" description="Change the reporting period to inspect earlier activity." />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Client</th><th>Service</th><th>Status</th><th className="right">Amount</th></tr></thead>
              <tbody>
                {data.transactions.map(tx => (
                  <tr key={tx.id}>
                    <td className="num">{shortDate(tx.occurredOn)}</td>
                    <td><StatusBadge status={tx.kind} label={tx.kind === "income" ? "Income" : "Expense"} /></td>
                    <td>{tx.description || tx.category || "—"}</td>
                    <td>{tx.clientName ?? "—"}</td>
                    <td>{tx.serviceName ?? "—"}</td>
                    <td><StatusBadge status={tx.status} /></td>
                    <td className="right num">{moneyIn(tx.amountMinor, tx.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <p className="bx-muted" style={{ marginTop: 14, fontSize: 11 }}>
        Revenue counts only payments marked received. Refunded and cancelled transactions are excluded from every total.
      </p>
    </>
  );
}
