import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Download, FileText, Pencil, Plus, Receipt, Search, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { DOCUMENT_CURRENCIES, DOCUMENT_TYPES, downloadBase64Pdf, moneyIn, shortDate, todayIso } from "../format";
import { ActionMenu, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Textarea, cls } from "../ui";

type DocType = (typeof DOCUMENT_TYPES)[number]["value"];

type LineItem = { description: string; quantity: number; unitPrice: string };

export default function Documents() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const newType = params.get("new");
  const openDoc = params.get("doc");
  const presetClient = params.get("client") ?? "";
  const presetProject = params.get("project") ?? "";

  const utils = trpc.useUtils();
  const [type, setType] = useState<"" | DocType>("");
  const [term, setTerm] = useState("");
  const [payOpen, setPayOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);

  const clients = trpc.business.clients.list.useQuery({});
  const projects = trpc.business.projects.list.useQuery({});
  const services = trpc.business.services.list.useQuery();
  const list = trpc.business.documents.list.useQuery({ type: type || undefined, q: term || undefined });
  const detail = trpc.business.documents.get.useQuery({ id: Number(openDoc) }, { enabled: Boolean(openDoc) });

  const [form, setForm] = useState({
    type: (DOCUMENT_TYPES.some(option => option.value === newType) ? newType : "invoice") as DocType,
    currency: "USD" as "USD" | "KES",
    clientId: presetClient,
    projectId: presetProject,
    issueDate: todayIso(),
    dueDate: "",
    discount: "",
    taxPercent: "",
    notes: "",
    paymentInstructions: "Pay by bank transfer or M-Pesa and quote the invoice number as the reference.",
  });
  const [items, setItems] = useState<LineItem[]>([{ description: "", quantity: 1, unitPrice: "" }]);
  const [payment, setPayment] = useState({ amount: "", occurredOn: todayIso(), method: "Bank transfer", reference: "" });

  useEffect(() => {
    if (DOCUMENT_TYPES.some(option => option.value === newType)) {
      setForm(current => ({ ...current, type: newType as DocType, clientId: presetClient || current.clientId, projectId: presetProject || current.projectId }));
    }
  }, [newType, presetClient, presetProject]);

  const closeCreate = () => navigate("/documents", { replace: true });
  const invalidate = async () => {
    await Promise.all([
      utils.business.documents.list.invalidate(),
      utils.business.documents.get.invalidate(),
      utils.business.dashboard.invalidate(),
      utils.business.clients.list.invalidate(),
      utils.business.projects.list.invalidate(),
    ]);
  };

  const create = trpc.business.documents.create.useMutation({
    onSuccess: async data => {
      toast.success(`${data.number} created as a draft`);
      closeCreate();
      setItems([{ description: "", quantity: 1, unitPrice: "" }]);
      await invalidate();
      navigate(`/documents?doc=${data.id}`);
    },
    onError: error => toast.error(error.message),
  });
  const update = trpc.business.documents.update.useMutation({
    onSuccess: async () => {
      toast.success("Document updated");
      setEditId(null);
      await invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const setStatus = trpc.business.documents.setStatus.useMutation({
    onSuccess: async () => { toast.success("Document updated"); await invalidate(); },
    onError: error => toast.error(error.message),
  });
  const pdf = trpc.business.documents.pdf.useMutation({
    onSuccess: data => { downloadBase64Pdf(data.base64, data.filename); toast.success("PDF downloaded"); },
    onError: error => toast.error(error.message),
  });
  const recordPayment = trpc.business.documents.recordPayment.useMutation({
    onSuccess: async () => {
      toast.success("Payment recorded against the invoice");
      setPayOpen(false);
      setPayment({ amount: "", occurredOn: todayIso(), method: "Bank transfer", reference: "" });
      await invalidate();
    },
    onError: error => toast.error(error.message),
  });

  const remove = trpc.business.documents.delete.useMutation({
    onSuccess: async () => {
      toast.success("Document deleted");
      navigate("/documents", { replace: true });
      await invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const deleteDocument = () => {
    const data = detail.data;
    if (!data) return;
    if (!window.confirm(`Delete ${data.document.number}? This cannot be undone. A document with payments recorded has to be cleared first.`)) return;
    remove.mutate({ id: data.document.id, reason: "Deleted from the documents register" });
  };

  const rows = list.data ?? [];
  const subtotal = items.reduce((total, item) => total + item.quantity * Math.round(Number(item.unitPrice || 0) * 100), 0);
  const discountMinor = Math.round(Number(form.discount || 0) * 100);
  const taxPercent = Number(form.taxPercent || 0);
  const discounted = Math.max(0, subtotal - discountMinor);
  const totalMinor = Math.round(discounted + (discounted * taxPercent) / 100);

  const projectOptions = (clientId: string) =>
    (projects.data ?? []).filter(project => !clientId || String(project.clientId) === clientId);

  const applyProjectBudget = () => {
    const project = (projects.data ?? []).find(item => String(item.id) === form.projectId);
    if (!project) {
      toast.error("Select a project first");
      return;
    }
    setItems([{ description: `${project.name} — project fee`, quantity: 1, unitPrice: (project.budgetMinor / 100).toFixed(2) }]);
  };

  const addService = (serviceId: string) => {
    const service = (services.data ?? []).find(item => String(item.id) === serviceId);
    if (!service) return;
    setItems(current => [...current.filter(item => item.description.trim() || item.unitPrice), { description: service.name, quantity: 1, unitPrice: (service.priceMinor / 100).toFixed(2) }]);
  };

  const submit = () => {
    const cleaned = items
      .filter(item => item.description.trim())
      .map(item => ({ description: item.description.trim(), quantity: Math.max(1, Math.round(item.quantity)), unitPriceMinor: Math.round(Number(item.unitPrice || 0) * 100) }));
    if (!form.clientId) return toast.error("Choose a client");
    if (cleaned.length === 0) return toast.error("Add at least one line item");
    if (editId) {
      update.mutate({
        id: editId,
        currency: form.currency,
        clientId: Number(form.clientId),
        projectId: form.projectId ? Number(form.projectId) : null,
        issueDate: form.issueDate,
        dueDate: form.dueDate || null,
        discountMinor,
        taxPercent: Math.round(taxPercent),
        notes: form.notes || null,
        paymentInstructions: form.paymentInstructions || null,
        items: cleaned,
      });
      return;
    }
    create.mutate({
      type: form.type,
      currency: form.currency,
      clientId: Number(form.clientId),
      projectId: form.projectId ? Number(form.projectId) : null,
      issueDate: form.issueDate,
      dueDate: form.dueDate || null,
      discountMinor,
      taxPercent: Math.round(taxPercent),
      notes: form.notes || null,
      paymentInstructions: form.paymentInstructions || null,
      items: cleaned,
    });
  };

  const openEditor = () => {
    const data = detail.data;
    if (!data) return;
    setForm({
      type: data.document.type as DocType,
      currency: (data.document.currency === "KES" ? "KES" : "USD") as "USD" | "KES",
      clientId: String(data.document.clientId),
      projectId: data.document.projectId ? String(data.document.projectId) : "",
      issueDate: data.document.issueDate,
      dueDate: data.document.dueDate ?? "",
      discount: data.document.discountMinor ? (data.document.discountMinor / 100).toFixed(2) : "",
      taxPercent: data.document.taxPercent ? String(data.document.taxPercent) : "",
      notes: data.document.notes ?? "",
      paymentInstructions: data.document.paymentInstructions ?? "",
    });
    setItems(
      data.items.length > 0
        ? data.items.map(item => ({ description: item.description, quantity: item.quantity, unitPrice: (item.unitPriceMinor / 100).toFixed(2) }))
        : [{ description: "", quantity: 1, unitPrice: "" }]
    );
    setEditId(data.document.id);
  };

  const creating = Boolean(newType && DOCUMENT_TYPES.some(option => option.value === newType));
  const editorOpen = creating || editId !== null;

  return (
    <>
      <PageHeader
        eyebrow="Billing paperwork"
        title="Invoices & quotations"
        description="Generated from live client, project and pricing data. Invoices only become paid when a payment is recorded."
        actions={
          <>
            <ActionMenu items={[{ label: "New quotation", icon: <FileText size={14} />, onSelect: () => navigate("/documents?new=quotation") }]} />
            <Button variant="primary" icon={<Plus size={14} />} onClick={() => navigate("/documents?new=invoice")}>New invoice</Button>
          </>
        }
      />

      <div className="bx-pill-row" style={{ marginBottom: 12 }}>
        <button className={cls("bx-pill", type === "" && "active")} onClick={() => setType("")}>All documents</button>
        {DOCUMENT_TYPES.map(option => (
          <button key={option.value} className={cls("bx-pill", type === option.value && "active")} onClick={() => setType(option.value)}>{option.label}s</button>
        ))}
      </div>

      <Card flush>
        <div className="bx-toolbar">
          <div className="bx-search">
            <Search size={14} />
            <Input placeholder="Search document number or notes…" value={term} onChange={event => setTerm(event.target.value)} />
          </div>
          <div className="bx-toolbar-spacer" />
          <span className="bx-muted" style={{ fontSize: 11.5 }}>{rows.length} document{rows.length === 1 ? "" : "s"}</span>
        </div>

        {list.isLoading ? (
          <Loading label="Loading documents" />
        ) : rows.length === 0 ? (
          <Empty
            icon={<FileText size={18} />}
            title={type || term ? "No documents match" : "No documents yet"}
            description={type || term ? "Try another document type or clear the search." : "Create your first invoice or quotation — it pulls the client and pricing from your records."}
            action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => navigate("/documents?new=invoice")}>New invoice</Button>}
          />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr><th>Number</th><th>Client</th><th>Issued</th><th>Due</th><th className="right">Total</th><th className="right">Paid</th><th className="right">Balance</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {rows.map(doc => (
                  <tr key={doc.id} className="clickable" onClick={() => navigate(`/documents?doc=${doc.id}`)}>
                    <td><div className="bx-row-title"><b>{doc.number}</b><small style={{ textTransform: "capitalize" }}>{doc.type}</small></div></td>
                    <td>{doc.clientName}</td>
                    <td className="num">{shortDate(doc.issueDate)}</td>
                    <td className="num">{shortDate(doc.dueDate)}</td>
                    <td className="right num">{moneyIn(doc.totalMinor, doc.currency)}</td>
                    <td className="right num" style={{ color: "var(--bx-green)" }}>{moneyIn(doc.paidMinor, doc.currency)}</td>
                    <td className="right num" style={{ color: doc.balanceMinor > 0 ? "var(--bx-amber)" : undefined }}>{moneyIn(doc.balanceMinor, doc.currency)}</td>
                    <td><StatusBadge status={doc.status} /></td>
                    <td className="right" onClick={event => event.stopPropagation()}>
                      <button className="bx-icon-btn" title="Download PDF" aria-label="Download PDF" onClick={() => pdf.mutate({ id: doc.id })}>
                        <Download size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editorOpen && (
        <Modal
          title={editId ? `Edit ${detail.data?.document.number ?? "document"}` : `New ${form.type}`}
          subtitle="Line items, discount and tax are calculated on the server."
          onClose={() => (editId ? setEditId(null) : closeCreate())}
          wide
          footer={
            <>
              <Button onClick={() => (editId ? setEditId(null) : closeCreate())}>Cancel</Button>
              <Button variant="primary" loading={create.isPending || update.isPending} onClick={submit}>
                {editId ? "Save changes" : `Create ${form.type}`}
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Document type">
              <Select value={form.type} disabled={Boolean(editId)} onChange={event => setForm({ ...form, type: event.target.value as DocType })}>
                {DOCUMENT_TYPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Client *">
              <Select value={form.clientId} onChange={event => setForm({ ...form, clientId: event.target.value, projectId: "" })}>
                <option value="">Select a client</option>
                {(clients.data ?? []).map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
              </Select>
            </Field>
            <Field label="Project">
              <Select value={form.projectId} onChange={event => setForm({ ...form, projectId: event.target.value })}>
                <option value="">Not linked</option>
                {projectOptions(form.clientId).map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
              </Select>
            </Field>
            <Field label="Issue date *"><Input type="date" value={form.issueDate} onChange={event => setForm({ ...form, issueDate: event.target.value })} /></Field>
            <Field label="Due date"><Input type="date" value={form.dueDate} onChange={event => setForm({ ...form, dueDate: event.target.value })} /></Field>
            <Field label="Currency">
              <Select value={form.currency} onChange={event => setForm({ ...form, currency: event.target.value as "USD" | "KES" })}>
                {DOCUMENT_CURRENCIES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
          </div>

          <div className="bx-divider" />
          <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
            <b style={{ fontSize: 12 }}>Line items</b>
            <div className="bx-toolbar-spacer" />
            <Button size="sm" onClick={applyProjectBudget} disabled={!form.projectId}>Use project budget</Button>
            <Select value="" onChange={event => { addService(event.target.value); event.target.value = ""; }} style={{ width: 200 }} aria-label="Add catalogue service">
              <option value="">Add from catalogue…</option>
              {(services.data ?? []).map(service => <option key={service.id} value={service.id}>{service.name}</option>)}
            </Select>
          </div>

          <div className="bx-items">
            <div className="bx-items-head"><span>Description</span><span>Qty</span><span>Unit price</span><span /></div>
            {items.map((item, index) => (
              <div className="bx-items-row" key={index}>
                <Input value={item.description} placeholder="Service or deliverable" onChange={event => setItems(items.map((row, i) => i === index ? { ...row, description: event.target.value } : row))} />
                <Input type="number" min="1" value={item.quantity} onChange={event => setItems(items.map((row, i) => i === index ? { ...row, quantity: Number(event.target.value) } : row))} />
                <Input type="number" min="0" step="0.01" value={item.unitPrice} placeholder="0.00" onChange={event => setItems(items.map((row, i) => i === index ? { ...row, unitPrice: event.target.value } : row))} />
                <button className="bx-icon-btn" aria-label="Remove line" disabled={items.length === 1} onClick={() => setItems(items.filter((_, i) => i !== index))}>
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={() => setItems([...items, { description: "", quantity: 1, unitPrice: "" }])}>Add line</Button>
          </div>

          <div className="bx-form-grid" style={{ marginTop: 12 }}>
            <Field label={`Discount (${form.currency})`}><Input type="number" min="0" step="0.01" value={form.discount} onChange={event => setForm({ ...form, discount: event.target.value })} placeholder="0.00" /></Field>
            <Field label="Tax / VAT %"><Input type="number" min="0" max="100" value={form.taxPercent} onChange={event => setForm({ ...form, taxPercent: event.target.value })} placeholder="0" /></Field>
            <Field label="Notes" className="full"><Textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} placeholder="Scope, validity, terms…" /></Field>
            <Field label="Payment instructions" className="full"><Textarea value={form.paymentInstructions} onChange={event => setForm({ ...form, paymentInstructions: event.target.value })} /></Field>
          </div>

          <div className="bx-totals">
            <div><span>Subtotal</span><b>{moneyIn(subtotal, form.currency)}</b></div>
            {discountMinor > 0 && <div><span>Discount</span><b>−{moneyIn(discountMinor, form.currency)}</b></div>}
            {taxPercent > 0 && <div><span>Tax ({taxPercent}%)</span><b>{moneyIn(totalMinor - discounted, form.currency)}</b></div>}
            <div className="grand"><span>Total</span><b>{moneyIn(totalMinor, form.currency)}</b></div>
          </div>
        </Modal>
      )}

      {openDoc && !editId && (
        <Modal
          title={detail.data ? `${detail.data.document.number}` : "Document"}
          subtitle={detail.data ? `${detail.data.document.type.toUpperCase()} · ${detail.data.client?.name ?? "Client"}` : undefined}
          onClose={() => navigate(type ? `/documents?type=${type}` : "/documents", { replace: true })}
          wide
          footer={
            detail.data && (
              <>
                <Button icon={<Download size={14} />} loading={pdf.isPending} onClick={() => pdf.mutate({ id: detail.data!.document.id })}>Download PDF</Button>
                {detail.data.document.status !== "void" && (
                  <Button icon={<Pencil size={14} />} onClick={openEditor}>Edit</Button>
                )}
                {detail.data.document.type === "invoice" && detail.data.balanceMinor > 0 && detail.data.document.status !== "void" && (
                  <Button variant="primary" icon={<Receipt size={14} />} onClick={() => { setPayment(current => ({ ...current, amount: (detail.data!.balanceMinor / 100).toFixed(2) })); setPayOpen(true); }}>Record payment</Button>
                )}
                {detail.data.document.status === "draft" && (
                  <Button icon={<Send size={14} />} onClick={() => setStatus.mutate({ id: detail.data!.document.id, status: "sent" })}>Mark sent</Button>
                )}
                {detail.data.document.status !== "void" && (
                  <Button variant="ghost" icon={<X size={14} />} onClick={() => setStatus.mutate({ id: detail.data!.document.id, status: "void" })}>Void</Button>
                )}
                <Button variant="ghost" icon={<Trash2 size={14} />} loading={remove.isPending} onClick={deleteDocument}>Delete</Button>
              </>
            )
          }
        >
          {detail.isLoading ? (
            <Loading label="Loading document" />
          ) : detail.error || !detail.data ? (
            <p className="bx-muted">{detail.error?.message ?? "Document unavailable"}</p>
          ) : (
            <>
              <div className="bx-grid bx-grid-4" style={{ marginBottom: 12 }}>
                <div><div className="bx-label">Total</div><b>{moneyIn(detail.data.document.totalMinor, detail.data.document.currency)}</b></div>
                <div><div className="bx-label">Paid</div><b style={{ color: "var(--bx-green)" }}>{moneyIn(detail.data.paidMinor, detail.data.document.currency)}</b></div>
                <div><div className="bx-label">Balance</div><b style={{ color: detail.data.balanceMinor > 0 ? "var(--bx-amber)" : undefined }}>{moneyIn(detail.data.balanceMinor, detail.data.document.currency)}</b></div>
                <div><div className="bx-label">Status</div><StatusBadge status={detail.data.document.status} /></div>
              </div>
              <dl className="bx-kv">
                <dt>Client</dt><dd>{detail.data.client?.name ?? "—"}{detail.data.client?.company ? ` · ${detail.data.client.company}` : ""}</dd>
                <dt>Project</dt><dd>{detail.data.project ? `${detail.data.project.code} · ${detail.data.project.name}` : "Not linked"}</dd>
                <dt>Issued</dt><dd>{shortDate(detail.data.document.issueDate)}</dd>
                <dt>Due</dt><dd>{shortDate(detail.data.document.dueDate)}</dd>
                <dt>Currency</dt><dd>{detail.data.document.currency}</dd>
              </dl>
              <div className="bx-table-wrap" style={{ marginTop: 10 }}>
                <table className="bx-table">
                  <thead><tr><th>Description</th><th className="right">Qty</th><th className="right">Unit</th><th className="right">Amount</th></tr></thead>
                  <tbody>
                    {detail.data.items.map(item => (
                      <tr key={item.id}>
                        <td>{item.description}</td>
                        <td className="right num">{item.quantity}</td>
                        <td className="right num">{moneyIn(item.unitPriceMinor, detail.data!.document.currency)}</td>
                        <td className="right num">{moneyIn(item.quantity * item.unitPriceMinor, detail.data!.document.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="bx-totals">
                <div><span>Subtotal</span><b>{moneyIn(detail.data.document.subtotalMinor, detail.data.document.currency)}</b></div>
                {detail.data.document.discountMinor > 0 && <div><span>Discount</span><b>−{moneyIn(detail.data.document.discountMinor, detail.data.document.currency)}</b></div>}
                {detail.data.document.taxPercent > 0 && <div><span>Tax ({detail.data.document.taxPercent}%)</span><b>{moneyIn(detail.data.document.totalMinor - detail.data.document.subtotalMinor + detail.data.document.discountMinor, detail.data.document.currency)}</b></div>}
                <div className="grand"><span>Total</span><b>{moneyIn(detail.data.document.totalMinor, detail.data.document.currency)}</b></div>
              </div>
              {detail.data.payments.length > 0 && (
                <>
                  <div className="bx-label" style={{ marginTop: 12 }}>Payments applied</div>
                  <ul className="bx-pay-list">
                    {detail.data.payments.map(tx => (
                      <li key={tx.id}>
                        <span>{shortDate(tx.occurredOn)} · {tx.method ?? "Payment"}</span>
                        <b>{moneyIn(tx.amountMinor, detail.data!.document.currency)}</b>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {detail.data.document.paymentInstructions && <p className="bx-muted" style={{ marginTop: 10, fontSize: 11.5 }}>{detail.data.document.paymentInstructions}</p>}
            </>
          )}
        </Modal>
      )}

      {payOpen && detail.data && (
        <Modal
          title="Record payment"
          subtitle={`${detail.data.document.number} · balance ${moneyIn(detail.data.balanceMinor, detail.data.document.currency)}`}
          onClose={() => setPayOpen(false)}
          footer={
            <>
              <Button onClick={() => setPayOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                loading={recordPayment.isPending}
                disabled={!payment.amount || Number(payment.amount) <= 0}
                onClick={() => recordPayment.mutate({
                  documentId: detail.data!.document.id,
                  amountMinor: Math.round(Number(payment.amount) * 100),
                  occurredOn: payment.occurredOn,
                  method: payment.method,
                  reference: payment.reference || null,
                })}
              >
                Save payment
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label={`Amount (${detail.data.document.currency}) *`}><Input type="number" min="0" step="0.01" value={payment.amount} onChange={event => setPayment({ ...payment, amount: event.target.value })} /></Field>
            <Field label="Date"><Input type="date" value={payment.occurredOn} onChange={event => setPayment({ ...payment, occurredOn: event.target.value })} /></Field>
            <Field label="Method"><Input value={payment.method} onChange={event => setPayment({ ...payment, method: event.target.value })} /></Field>
            <Field label="Reference"><Input value={payment.reference} onChange={event => setPayment({ ...payment, reference: event.target.value })} placeholder="Bank reference" /></Field>
          </div>
          <p className="bx-hint">The invoice status updates automatically from recorded payments — partial, then paid.</p>
        </Modal>
      )}
    </>
  );
}
