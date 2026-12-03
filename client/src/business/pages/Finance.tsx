import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { ArrowDownLeft, ArrowUpRight, Download, Landmark, Pencil, Plus, Receipt, Search, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { DOCUMENT_CURRENCIES, EXPENSE_CATEGORIES, PAYMENT_METHODS, downloadCsv, moneyEach, moneyIn, monthStartIso, shortDate, todayIso, yearStartIso } from "../format";
import { ActionMenu, Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Textarea, cls } from "../ui";

type Kind = "income" | "expense";

const presetRange = (preset: string): { from: string; to: string } => {
  const today = todayIso();
  const [year, month] = today.split("-").map(Number);
  if (preset === "month") return { from: monthStartIso(), to: today };
  if (preset === "last_month") {
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const lastDay = new Date(prevYear, prevMonth, 0).getDate();
    return { from: `${prevYear}-${String(prevMonth).padStart(2, "0")}-01`, to: `${prevYear}-${String(prevMonth).padStart(2, "0")}-${lastDay}` };
  }
  if (preset === "quarter") {
    const quarterStart = Math.floor((month - 1) / 3) * 3 + 1;
    return { from: `${year}-${String(quarterStart).padStart(2, "0")}-01`, to: today };
  }
  if (preset === "year") return { from: yearStartIso(), to: today };
  return { from: "2000-01-01", to: today };
};

export default function Finance() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const newKind = params.get("new");
  const presetClient = params.get("client") ?? "";
  const presetProject = params.get("project") ?? "";

  const utils = trpc.useUtils();
  // Opens on the year rather than the month: on the first day of a month a month view is empty.
  const [preset, setPreset] = useState("year");
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const range = custom ?? presetRange(preset);
  const [kind, setKind] = useState<"" | Kind>("");
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState<number | null>(null);

  const clients = trpc.business.clients.list.useQuery({});
  const projects = trpc.business.projects.list.useQuery({});
  const services = trpc.business.services.list.useQuery();
  // Offered on income rows so a payment recorded here also reduces that invoice's balance.
  const invoices = trpc.business.documents.list.useQuery({ type: "invoice" });
  const summary = trpc.business.transactions.summary.useQuery({ from: range.from, to: range.to });
  const list = trpc.business.transactions.list.useQuery({
    from: range.from,
    to: range.to,
    kind: kind || undefined,
    q: term || undefined,
    limit: 300,
  });

  const [form, setForm] = useState({
    kind: (newKind === "expense" ? "expense" : "income") as Kind,
    occurredOn: todayIso(),
    amount: "",
    currency: "USD" as "USD" | "KES",
    clientId: presetClient,
    projectId: presetProject,
    serviceId: "",
    invoiceId: "",
    category: "Software subscriptions",
    method: "Bank transfer",
    reference: "",
    description: "",
    receiptUrl: "",
    status: "received" as "received" | "pending" | "refunded" | "cancelled",
  });
  const [draft, setDraft] = useState({
    occurredOn: todayIso(),
    amount: "",
    currency: "USD" as "USD" | "KES",
    clientId: "",
    projectId: "",
    invoiceId: "",
    category: "",
    method: "",
    reference: "",
    description: "",
    status: "received" as "received" | "pending" | "refunded" | "cancelled",
    reason: "",
  });

  useEffect(() => {
    if (newKind === "income" || newKind === "expense") {
      setForm(current => ({
        ...current,
        kind: newKind,
        occurredOn: todayIso(),
        clientId: presetClient || current.clientId,
        projectId: presetProject || current.projectId,
      }));
    }
  }, [newKind, presetClient, presetProject]);

  const close = () => navigate("/finance", { replace: true });
  const invalidate = async () => {
    await Promise.all([
      utils.business.transactions.list.invalidate(),
      utils.business.transactions.summary.invalidate(),
      utils.business.dashboard.invalidate(),
      utils.business.clients.list.invalidate(),
      utils.business.projects.list.invalidate(),
      utils.business.documents.list.invalidate(),
      utils.business.documents.get.invalidate(),
    ]);
  };

  const create = trpc.business.transactions.create.useMutation({
    onSuccess: async () => {
      toast.success(form.kind === "income" ? "Income recorded" : "Expense recorded");
      setForm(current => ({ ...current, amount: "", reference: "", description: "" }));
      close();
      await invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const update = trpc.business.transactions.update.useMutation({
    onSuccess: async () => {
      toast.success("Transaction corrected — change saved to the audit log");
      setEditing(null);
      await invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const remove = trpc.business.transactions.delete.useMutation({
    onSuccess: async () => {
      toast.success("Transaction deleted — invoice balances recalculated");
      setEditing(null);
      await invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const deleteTransaction = (id: number) => {
    if (!window.confirm("Delete this transaction? Invoice balances and revenue are recalculated and the deletion stays in the audit log.")) return;
    remove.mutate({ id, reason: "Deleted from the finance register" });
  };

  const rows = list.data ?? [];
  const totals = summary.data;
  const openCreate = (nextKind: Kind) => {
    setForm(current => ({ ...current, kind: nextKind, occurredOn: todayIso() }));
    navigate(`/finance?new=${nextKind}`, { replace: true });
  };

  const projectOptions = (clientId: string) =>
    (projects.data ?? []).filter(project => !clientId || String(project.clientId) === clientId);

  // Only invoices issued to the chosen client are offered — the server refuses any other link.
  const invoiceOptions = (clientId: string) =>
    (invoices.data ?? []).filter(
      invoice => invoice.status !== "void" && (!clientId || String(invoice.clientId) === clientId)
    );

  const submit = () => create.mutate({
    kind: form.kind,
    occurredOn: form.occurredOn,
    amountMinor: Math.round(Number(form.amount || 0) * 100),
    currency: form.currency,
    clientId: form.clientId ? Number(form.clientId) : null,
    projectId: form.projectId ? Number(form.projectId) : null,
    serviceId: form.serviceId ? Number(form.serviceId) : null,
    category: form.kind === "expense" ? form.category : null,
    method: form.method || null,
    reference: form.reference || null,
    description: form.description || null,
    status: form.status,
    invoiceId: form.kind === "income" && form.invoiceId ? Number(form.invoiceId) : null,
    receiptUrl: form.receiptUrl.trim() || null,
  });

  const exportCsv = () => {
    const totalRows = (label: string, list: { currency: string; amountMinor: number }[] | undefined) =>
      (list ?? []).map(row => ["Totals", "", "", "", "", "", "", "", `${label} (${row.currency})`, row.currency, (row.amountMinor / 100).toFixed(2)]);
    downloadCsv(`agentplus-transactions-${range.from}-to-${range.to}.csv`, [
      ["Date", "Type", "Description", "Client", "Project", "Category", "Method", "Reference", "Status", "Currency", "Amount"],
      ...rows.map(tx => [
        tx.occurredOn,
        tx.kind,
        tx.description ?? "",
        tx.clientName ?? "",
        tx.projectName ?? "",
        tx.category ?? "",
        tx.method ?? "",
        tx.reference ?? "",
        tx.status,
        tx.currency,
        (tx.amountMinor / 100).toFixed(2),
      ]),
      [],
      ...totalRows("Revenue", totals?.revenueByCurrency),
      ...totalRows("Expenses", totals?.expenseByCurrency),
      ...totalRows("Net", totals?.netByCurrency),
    ]);
    toast.success("CSV exported");
  };

  const openEdit = (id: number) => {
    const tx = rows.find(row => row.id === id);
    if (!tx) return;
    setDraft({
      occurredOn: tx.occurredOn,
      amount: (tx.amountMinor / 100).toFixed(2),
      // A row keeps the currency it was recorded in; only an invoice-linked row is forced to follow it.
      currency: (tx.currency === "KES" ? "KES" : "USD") as "USD" | "KES",
      clientId: tx.clientId ? String(tx.clientId) : "",
      projectId: tx.projectId ? String(tx.projectId) : "",
      invoiceId: tx.invoiceId ? String(tx.invoiceId) : "",
      category: tx.category ?? "",
      method: tx.method ?? "",
      reference: tx.reference ?? "",
      description: tx.description ?? "",
      status: tx.status,
      reason: "",
    });
    setEditing(id);
  };

  return (
    <>
      <PageHeader
        eyebrow="Money in, money out"
        title="Finance"
        description="Every payment, deposit, refund and expense — validated on the server and written to the audit log."
        actions={
          <>
            <ActionMenu
              items={[
                { label: "Record expense", icon: <ArrowDownLeft size={14} />, onSelect: () => openCreate("expense") },
                { label: "Export CSV", icon: <Download size={14} />, onSelect: exportCsv },
              ]}
            />
            <Button variant="primary" icon={<ArrowUpRight size={14} />} onClick={() => openCreate("income")}>Record income</Button>
          </>
        }
      />

      <div className="bx-stats" style={{ marginBottom: 14 }}>
        <article className="bx-stat">
          <span className="bx-stat-accent green" />
          <div className="bx-stat-label"><ArrowUpRight size={13} /> Revenue received</div>
          <div className="bx-stat-value">{moneyEach(totals?.revenueByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{totals?.count ?? 0} transactions in range · pending {moneyEach(totals?.pendingIncomeByCurrency, row => row.amountMinor)}</div>
        </article>
        <article className="bx-stat">
          <span className="bx-stat-accent red" />
          <div className="bx-stat-label"><ArrowDownLeft size={13} /> Expenses</div>
          <div className="bx-stat-value">{moneyEach(totals?.expenseByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">{totals?.byCategory.length ?? 0} categories used</div>
        </article>
        <article className="bx-stat">
          <div className="bx-stat-label"><Landmark size={13} /> Net result</div>
          <div className="bx-stat-value">{moneyEach(totals?.netByCurrency, row => row.amountMinor)}</div>
          <div className="bx-stat-note">Revenue less expenses, refunds excluded</div>
        </article>
        <article className="bx-stat">
          <div className="bx-stat-label"><Receipt size={13} /> Period</div>
          <div className="bx-stat-value" style={{ fontSize: 18 }}>{shortDate(range.from)} – {shortDate(range.to)}</div>
          <div className="bx-stat-note">Change the range below</div>
        </article>
      </div>

      <Card flush>
        <div className="bx-toolbar wrap">
          <div className="bx-seg">
            {[
              { value: "month", label: "This month" },
              { value: "last_month", label: "Last month" },
              { value: "quarter", label: "Quarter" },
              { value: "year", label: "Year" },
              { value: "all", label: "All time" },
            ].map(option => (
              <button
                key={option.value}
                className={cls("bx-seg-item", !custom && preset === option.value && "active")}
                onClick={() => { setCustom(null); setPreset(option.value); }}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="bx-range">
            <Input type="date" value={range.from} onChange={event => setCustom({ ...range, from: event.target.value })} />
            <span className="bx-muted">to</span>
            <Input type="date" value={range.to} onChange={event => setCustom({ ...range, to: event.target.value })} />
          </div>
          <div className="bx-toolbar-spacer" />
          <div className="bx-seg">
            <button className={cls("bx-seg-item", kind === "" && "active")} onClick={() => setKind("")}>All</button>
            <button className={cls("bx-seg-item", kind === "income" && "active")} onClick={() => setKind("income")}>Income</button>
            <button className={cls("bx-seg-item", kind === "expense" && "active")} onClick={() => setKind("expense")}>Expenses</button>
          </div>
          <div className="bx-search" style={{ width: 260 }}>
            <Search size={14} />
            <Input placeholder="Search description or reference" value={term} onChange={event => setTerm(event.target.value)} />
          </div>
        </div>

        {list.isLoading ? (
          <Loading label="Loading transactions" />
        ) : rows.length === 0 ? (
          <Empty
            icon={<Wallet size={18} />}
            title="No transactions in this period"
            description="Record income or an expense, or widen the date range to see earlier activity."
            action={<div style={{ display: "flex", gap: 8 }}><Button variant="primary" onClick={() => openCreate("income")}>Record income</Button><Button onClick={() => openCreate("expense")}>Record expense</Button></div>}
          />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr>
                  <th>Date</th><th>Description</th><th>Client / project</th><th>Category / method</th><th>Status</th><th className="right">Amount</th><th />
                </tr>
              </thead>
              <tbody>
                {rows.map(tx => (
                  <tr key={tx.id}>
                    <td className="num">{shortDate(tx.occurredOn)}</td>
                    <td>
                      <div className="bx-row-title">
                        <b>{tx.description || (tx.kind === "income" ? "Income" : tx.category || "Expense")}</b>
                        <small>
                          {tx.reference || (tx.kind === "income" ? "Income" : "Expense")}
                          {tx.invoiceId ? " · linked invoice" : ""}
                          {tx.receiptUrl ? <> · <a className="bx-link" href={tx.receiptUrl} target="_blank" rel="noreferrer">receipt</a></> : null}
                        </small>
                      </div>
                    </td>
                    <td>
                      <div className="bx-row-title">
                        <span style={{ fontSize: 12 }}>{tx.clientName ?? "—"}</span>
                        <small>{tx.projectName ?? "No project"}</small>
                      </div>
                    </td>
                    <td>
                      <div className="bx-row-title">
                        <span style={{ fontSize: 12 }}>{tx.category || "—"}</span>
                        <small>{tx.method || "Unspecified method"}</small>
                      </div>
                    </td>
                    <td><StatusBadge status={tx.status} /></td>
                    <td className="right num" style={{ color: tx.kind === "income" ? "var(--bx-green)" : "var(--bx-red)", fontWeight: 600 }}>
                      {tx.kind === "income" ? "+" : "−"}{moneyIn(tx.amountMinor, tx.currency)}
                    </td>
                    <td className="right">
                      <div style={{ display: "flex", gap: 2, justifyContent: "flex-end" }}>
                        <button className="bx-icon-btn" aria-label="Correct transaction" title="Correct transaction" onClick={() => openEdit(tx.id)}>
                          <Pencil size={13} />
                        </button>
                        <button className="bx-icon-btn" aria-label="Delete transaction" title="Delete transaction" onClick={() => deleteTransaction(tx.id)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {summary.data && summary.data.byCategory.length > 0 && (
        <div className="bx-grid bx-grid-2" style={{ marginTop: 14 }}>
          <Card title="Expenses by category" subtitle={`${shortDate(range.from)} – ${shortDate(range.to)}`}>
            <ul className="bx-barlist">
              {summary.data.byCategory.sort((a, b) => b.value - a.value).map(row => {
                const max = Math.max(...summary.data!.byCategory.map(entry => entry.value), 1);
                return (
                  <li key={row.name}>
                    <div className="bx-barlist-top"><span>{row.name}</span><b>{moneyIn(row.value, summary.data.currency)}</b></div>
                    <div className="bx-barlist-track"><i style={{ width: `${Math.round((row.value / max) * 100)}%`, background: "var(--bx-red)" }} /></div>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card title="Cash received by method" subtitle="How clients are paying">
            {summary.data.byMethod.length === 0 ? (
              <p className="bx-muted">No income recorded in this period.</p>
            ) : (
              <ul className="bx-barlist">
                {summary.data.byMethod.sort((a, b) => b.value - a.value).map(row => {
                  const max = Math.max(...summary.data!.byMethod.map(entry => entry.value), 1);
                  return (
                    <li key={row.name}>
                      <div className="bx-barlist-top"><span>{row.name}</span><b>{moneyIn(row.value, summary.data.currency)}</b></div>
                      <div className="bx-barlist-track"><i style={{ width: `${Math.round((row.value / max) * 100)}%`, background: "var(--bx-green)" }} /></div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}

      {(newKind === "income" || newKind === "expense") && (
        <Modal
          title={form.kind === "income" ? "Record income" : "Record expense"}
          subtitle={form.kind === "income" ? "Adds to received revenue once marked received." : "Reduces net operating result immediately."}
          onClose={close}
          wide
          footer={
            <>
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                loading={create.isPending}
                disabled={!form.amount || Number(form.amount) <= 0 || (form.kind === "expense" && !form.category)}
                onClick={submit}
              >
                Save transaction
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Type">
              <Select value={form.kind} onChange={event => setForm({ ...form, kind: event.target.value as Kind })}>
                <option value="income">Income / payment received</option>
                <option value="expense">Expense</option>
              </Select>
            </Field>
            <Field label="Date *"><Input type="date" value={form.occurredOn} onChange={event => setForm({ ...form, occurredOn: event.target.value })} /></Field>
            <Field label={`Amount (${form.currency}) *`}><Input type="number" min="0" step="0.01" value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} placeholder="0.00" /></Field>
            <Field label="Currency" hint={form.invoiceId ? "Follows the invoice" : "Amounts are not converted"}>
              <Select value={form.currency} onChange={event => setForm({ ...form, currency: event.target.value as "USD" | "KES" })}>
                {DOCUMENT_CURRENCIES.map(currency => <option key={currency.value} value={currency.value}>{currency.label}</option>)}
              </Select>
            </Field>
            <Field label="Payment status">
              <Select value={form.status} onChange={event => setForm({ ...form, status: event.target.value as typeof form.status })}>
                <option value="received">Received</option>
                <option value="pending">Pending</option>
                {form.kind === "income" && <option value="refunded">Refunded</option>}
                <option value="cancelled">Cancelled</option>
              </Select>
            </Field>

            {form.kind === "income" ? (
              <>
                <Field label="Client">
                  <Select value={form.clientId} onChange={event => setForm({ ...form, clientId: event.target.value, projectId: "", invoiceId: "" })}>
                    <option value="">Not linked</option>
                    {(clients.data ?? []).map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
                  </Select>
                </Field>
                <Field label="Project">
                  <Select value={form.projectId} onChange={event => setForm({ ...form, projectId: event.target.value })}>
                    <option value="">Not linked</option>
                    {projectOptions(form.clientId).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                  </Select>
                </Field>
                <Field label="Service">
                  <Select value={form.serviceId} onChange={event => setForm({ ...form, serviceId: event.target.value })}>
                    <option value="">Not linked</option>
                    {(services.data ?? []).map(service => <option key={service.id} value={service.id}>{service.name}</option>)}
                  </Select>
                </Field>
                <Field label="Apply to invoice" hint={form.clientId ? "Deducts from the outstanding balance" : "Choose a client first"}>
                  <Select
                    value={form.invoiceId}
                    onChange={event => {
                      const invoice = (invoices.data ?? []).find(row => String(row.id) === event.target.value);
                      setForm(current => ({
                        ...current,
                        invoiceId: event.target.value,
                        clientId: invoice ? String(invoice.clientId) : current.clientId,
                        currency: invoice ? ((invoice.currency === "KES" ? "KES" : "USD") as "USD" | "KES") : current.currency,
                      }));
                    }}
                  >
                    <option value="">{form.clientId ? "Not linked" : "Choose a client first"}</option>
                    {invoiceOptions(form.clientId).map(invoice => (
                      <option key={invoice.id} value={invoice.id}>{invoice.number} · {moneyIn(invoice.balanceMinor, invoice.currency)} left</option>
                    ))}
                  </Select>
                </Field>
              </>
            ) : (
              <Field label="Expense category *" className="full">
                <Select value={form.category} onChange={event => setForm({ ...form, category: event.target.value })}>
                  {EXPENSE_CATEGORIES.map(category => <option key={category} value={category}>{category}</option>)}
                </Select>
              </Field>
            )}

            <Field label="Payment method">
              <Select value={form.method} onChange={event => setForm({ ...form, method: event.target.value })}>
                {PAYMENT_METHODS.map(method => <option key={method} value={method}>{method}</option>)}
              </Select>
            </Field>
            <Field label="Reference" hint="Invoice no., bank ref, vendor receipt"><Input value={form.reference} onChange={event => setForm({ ...form, reference: event.target.value })} /></Field>
            <Field label="Description" className="full">
              <Textarea value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder={form.kind === "income" ? "Deposit for AI support agent build" : "OpenAI API usage for October"} />
            </Field>
            {form.kind === "expense" && (
              <Field label="Receipt / supporting document" hint="Link to the receipt in Drive, Dropbox or your file store" className="full">
                <Input value={form.receiptUrl} onChange={event => setForm({ ...form, receiptUrl: event.target.value })} placeholder="https://…" />
              </Field>
            )}
          </div>
          {form.kind === "income" && form.status === "pending" && (
            <p className="bx-hint">Pending income is tracked but excluded from revenue until you mark it received.</p>
          )}
        </Modal>
      )}

      {editing !== null && (
        <Modal
          title="Correct transaction"
          subtitle="Corrections are permanent records in the audit log."
          onClose={() => setEditing(null)}
          wide
          footer={
            <>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={update.isPending}
                disabled={!draft.amount || Number(draft.amount) < 0}
                onClick={() => update.mutate({
                  id: editing,
                  occurredOn: draft.occurredOn,
                  amountMinor: Math.round(Number(draft.amount) * 100),
                  currency: draft.currency,
                  clientId: draft.clientId ? Number(draft.clientId) : null,
                  projectId: draft.projectId ? Number(draft.projectId) : null,
                  category: draft.category || null,
                  method: draft.method || null,
                  reference: draft.reference || null,
                  description: draft.description || null,
                  status: draft.status,
                  invoiceId: draft.invoiceId ? Number(draft.invoiceId) : null,
                  reason: draft.reason || "Payment correction",
                })}
              >
                Save correction
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Date"><Input type="date" value={draft.occurredOn} onChange={event => setDraft({ ...draft, occurredOn: event.target.value })} /></Field>
            <Field label={`Amount (${draft.currency})`}><Input type="number" min="0" step="0.01" value={draft.amount} onChange={event => setDraft({ ...draft, amount: event.target.value })} /></Field>
            <Field label="Currency">
              <Select value={draft.currency} onChange={event => setDraft({ ...draft, currency: event.target.value as "USD" | "KES" })}>
                {DOCUMENT_CURRENCIES.map(currency => <option key={currency.value} value={currency.value}>{currency.value}</option>)}
              </Select>
            </Field>
            <Field label="Status">
              <Select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as typeof draft.status })}>
                <option value="received">Received</option>
                <option value="pending">Pending</option>
                <option value="refunded">Refunded</option>
                <option value="cancelled">Cancelled</option>
              </Select>
            </Field>
            <Field label="Method"><Input value={draft.method} onChange={event => setDraft({ ...draft, method: event.target.value })} /></Field>
            <Field label="Client">
              <Select value={draft.clientId} onChange={event => setDraft({ ...draft, clientId: event.target.value, projectId: "", invoiceId: "" })}>
                <option value="">Not linked</option>
                {(clients.data ?? []).map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
              </Select>
            </Field>
            <Field label="Project">
              <Select value={draft.projectId} onChange={event => setDraft({ ...draft, projectId: event.target.value })}>
                <option value="">Not linked</option>
                {projectOptions(draft.clientId).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
              </Select>
            </Field>
            <Field label="Invoice" hint={draft.clientId ? "Changing this recalculates both invoices" : "Choose a client first"}>
              <Select
                value={draft.invoiceId}
                onChange={event => {
                  const invoice = (invoices.data ?? []).find(row => String(row.id) === event.target.value);
                  setDraft(current => ({
                    ...current,
                    invoiceId: event.target.value,
                    clientId: invoice ? String(invoice.clientId) : current.clientId,
                    currency: invoice ? ((invoice.currency === "KES" ? "KES" : "USD") as "USD" | "KES") : current.currency,
                  }));
                }}
              >
                <option value="">{draft.clientId ? "Not linked" : "Choose a client first"}</option>
                {invoiceOptions(draft.clientId).map(invoice => (
                  <option key={invoice.id} value={invoice.id}>{invoice.number} · {moneyIn(invoice.balanceMinor, invoice.currency)} left</option>
                ))}
              </Select>
            </Field>
            <Field label="Category"><Input value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value })} /></Field>
            <Field label="Reference"><Input value={draft.reference} onChange={event => setDraft({ ...draft, reference: event.target.value })} /></Field>
            <Field label="Description" className="full"><Input value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
            <Field label="Reason for correction *" className="full"><Input value={draft.reason} onChange={event => setDraft({ ...draft, reason: event.target.value })} placeholder="Typo in amount, refund issued, bank fee…" /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
