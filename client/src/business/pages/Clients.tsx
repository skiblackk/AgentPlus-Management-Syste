import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { Download, Plus, Search, Users } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { CLIENT_TYPES, downloadCsv, money, shortDate, useNewFlag } from "../format";
import { ActionMenu, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Textarea, cls } from "../ui";

const emptyForm = {
  name: "",
  company: "",
  email: "",
  phone: "",
  location: "",
  type: "lead",
  source: "",
  notes: "",
};

export default function Clients() {
  const [open, close] = useNewFlag();
  const [, navigate] = useLocation();
  const session = trpc.business.session.useQuery();
  const [term, setTerm] = useState("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState<"recent" | "name" | "outstanding">("recent");
  const [form, setForm] = useState(emptyForm);
  const utils = trpc.useUtils();
  const list = trpc.business.clients.list.useQuery({ q: term || undefined, type: type ? (type as "lead") : undefined, sort });

  const create = trpc.business.clients.create.useMutation({
    onSuccess: async () => {
      toast.success("Client added to the CRM");
      setForm(emptyForm);
      close();
      await Promise.all([utils.business.clients.list.invalidate(), utils.business.dashboard.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const rows = list.data ?? [];
  const canSeeMoney = session.data?.permissions.finance ?? false;
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) map.set(row.type, (map.get(row.type) ?? 0) + 1);
    return map;
  }, [rows]);

  const exportCsv = () => {
    // Money columns are only exported for members allowed to see finance.
    downloadCsv(`agentplus-clients-${new Date().toISOString().slice(0, 10)}.csv`, [
      [
        "Client ID", "Name", "Company", "Email", "Phone", "Location", "Type", "Source", "Added",
        ...(canSeeMoney ? ["Received (USD)", "Outstanding (USD)"] : []),
      ],
      ...rows.map(row => [
        row.code,
        row.name,
        row.company ?? "",
        row.email ?? "",
        row.phone ?? "",
        row.location ?? "",
        row.type,
        row.source ?? "",
        row.createdAt.toISOString().slice(0, 10),
        ...(canSeeMoney ? [(row.receivedMinor / 100).toFixed(2), (row.outstandingMinor / 100).toFixed(2)] : []),
      ]),
    ]);
    toast.success("Client list exported");
  };

  return (
    <>
      <PageHeader
        eyebrow="Client relationships"
        title="Clients"
        description="Every lead, prospect and active account with its full commercial history."
        actions={
          <>
            <ActionMenu items={[{ label: "Export CSV", icon: <Download size={14} />, onSelect: exportCsv }]} />
            <Button variant="primary" icon={<Plus size={14} />} onClick={() => { setForm(emptyForm); navigate("/clients?new=1"); }}>Add client</Button>
          </>
        }
      />

      <div className="bx-pill-row" style={{ marginBottom: 12 }}>
        <button className={cls("bx-pill", type === "" && "active")} onClick={() => setType("")}>All clients</button>
        {CLIENT_TYPES.map(option => (
          <button key={option.value} className={cls("bx-pill", type === option.value && "active")} onClick={() => setType(option.value)}>
            {option.label}{counts.get(option.value) ? ` · ${counts.get(option.value)}` : ""}
          </button>
        ))}
      </div>

      <Card flush>
        <div className="bx-toolbar">
          <div className="bx-search">
            <Search size={14} />
            <Input placeholder="Search name, company, email, code…" value={term} onChange={event => setTerm(event.target.value)} />
          </div>
          <div className="bx-toolbar-spacer" />
          <Select value={sort} onChange={event => setSort(event.target.value as typeof sort)} style={{ width: 190 }}>
            <option value="recent">Newest first</option>
            <option value="name">Name A–Z</option>
            {canSeeMoney && <option value="outstanding">Largest balance</option>}
          </Select>
        </div>

        {list.isLoading ? (
          <Loading label="Loading clients" />
        ) : rows.length === 0 ? (
          <Empty
            icon={<Users size={18} />}
            title={term || type ? "No clients match these filters" : "No clients yet"}
            description={term || type ? "Try a different search or clear the filters." : "Add the first client to start tracking projects, payments and documents."}
            action={<Button variant="primary" icon={<Plus size={14} />} onClick={() => { setForm(emptyForm); navigate("/clients?new=1"); }}>Add client</Button>}
          />
        ) : (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Status</th>
                  <th>Contact</th>
                  <th>Location</th>
                  <th>Added</th>
                  {canSeeMoney && <th className="right">Received</th>}
                  {canSeeMoney && <th className="right">Outstanding</th>}
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id} className="clickable" onClick={() => navigate(`/clients/${row.id}`)}>
                    <td>
                      <div className="bx-row-title">
                        <b>{row.name}</b>
                        <small>{row.company ? `${row.company} · ` : ""}{row.code}</small>
                      </div>
                    </td>
                    <td><StatusBadge status={row.type} /></td>
                    <td>
                      <div className="bx-row-title">
                        <span style={{ fontSize: 12 }}>{row.email || "—"}</span>
                        <small>{row.phone || "No phone"}</small>
                      </div>
                    </td>
                    <td>{row.location || "—"}</td>
                    <td className="num">{shortDate(row.createdAt.toISOString().slice(0, 10))}</td>
                    {canSeeMoney && <td className="right num">{money(row.receivedMinor)}</td>}
                    {canSeeMoney && (
                      <td className="right num" style={{ color: row.outstandingMinor > 0 ? "var(--bx-amber)" : undefined, fontWeight: row.outstandingMinor > 0 ? 600 : 400 }}>
                        {money(row.outstandingMinor)}
                      </td>
                    )}
                    <td className="right">
                      <Link href={`/clients/${row.id}`} className="bx-btn bx-btn-ghost bx-btn-sm">View</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {open && (
        <Modal
          title="Add client"
          subtitle="Creates a CRM record — no financial entry is made."
          onClose={close}
          footer={
            <>
              <Button onClick={close}>Cancel</Button>
              <Button
                variant="primary"
                loading={create.isPending}
                disabled={!form.name.trim()}
                onClick={() => create.mutate({
                  name: form.name.trim(),
                  company: form.company || null,
                  email: form.email || null,
                  phone: form.phone || null,
                  location: form.location || null,
                  type: form.type as (typeof CLIENT_TYPES)[number]["value"],
                  source: form.source || null,
                  notes: form.notes || null,
                })}
              >
                Create client
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Full name *" className="full"><Input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Acme Traders Ltd" /></Field>
            <Field label="Company"><Input value={form.company} onChange={event => setForm({ ...form, company: event.target.value })} /></Field>
            <Field label="Client category">
              <Select value={form.type} onChange={event => setForm({ ...form, type: event.target.value })}>
                {CLIENT_TYPES.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Email"><Input type="email" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} placeholder="ops@company.com" /></Field>
            <Field label="Phone"><Input value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} placeholder="+254 712 345 678" /></Field>
            <Field label="Location"><Input value={form.location} onChange={event => setForm({ ...form, location: event.target.value })} placeholder="Nairobi, Kenya" /></Field>
            <Field label="Source"><Input value={form.source} onChange={event => setForm({ ...form, source: event.target.value })} placeholder="Referral, website, outbound…" /></Field>
            <Field label="Notes" className="full"><Textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} placeholder="Context, needs, history…" /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}
