import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { FileText, Package, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { priceMoney } from "../format";
import { ActionMenu, Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Textarea } from "../ui";

const cadence = (interval?: string | null): string => {
  const value = interval?.toLowerCase();
  if (!value || value === "monthly" || value === "month") return "per month";
  if (value === "annual" || value === "annually" || value === "yearly") return "per year";
  if (value === "quarterly") return "per quarter";
  return `per ${interval}`;
};

const BILLING = [
  { value: "one_time", label: "One-time project" },
  { value: "recurring", label: "Recurring retainer" },
  { value: "maintenance", label: "Maintenance plan" },
] as const;

const emptyDraft = {
  id: 0,
  name: "",
  category: "AI agents",
  description: "",
  price: "",
  maxPrice: "",
  maxOpen: false,
  note: "",
  features: "",
  billing: "one_time" as (typeof BILLING)[number]["value"],
  interval: "",
  active: true,
};

export default function Services() {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const canEdit = (session.data?.permissions.finance || session.data?.permissions.team) ?? false;
  const query = trpc.business.services.list.useQuery();
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("");
  const [draft, setDraft] = useState<typeof emptyDraft | null>(null);
  const [tidyOpen, setTidyOpen] = useState(false);
  const legacy = trpc.business.services.legacyPlaceholders.useQuery();

  const cleanup = trpc.business.services.cleanupPlaceholders.useMutation({
    onSuccess: async data => {
      toast.success(
        data.removed === 0
          ? "Nothing to remove — remaining placeholders are still in use"
          : `${data.removed} placeholder service${data.removed === 1 ? "" : "s"} removed`
      );
      setTidyOpen(false);
      await Promise.all([utils.business.services.list.invalidate(), legacy.refetch()]);
    },
    onError: error => toast.error(error.message),
  });

  const save = trpc.business.services.update.useMutation({
    onSuccess: async () => { toast.success("Service updated"); setDraft(null); await utils.business.services.list.invalidate(); },
    onError: error => toast.error(error.message),
  });
  const create = trpc.business.services.create.useMutation({
    onSuccess: async () => { toast.success("Service added to the catalogue"); setDraft(null); await utils.business.services.list.invalidate(); },
    onError: error => toast.error(error.message),
  });

  const rows = query.data ?? [];
  const categories = useMemo(() => Array.from(new Set(rows.map(row => row.category))).sort(), [rows]);
  const filtered = rows.filter(row =>
    (!category || row.category === category) &&
    (!term || `${row.name} ${row.category} ${row.description ?? ""}`.toLowerCase().includes(term.toLowerCase()))
  );
  const grouped = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const row of filtered) {
      map.set(row.category, [...(map.get(row.category) ?? []), row]);
    }
    return [...map.entries()];
  }, [filtered]);

  const draftPrice = draft ? Number(draft.price || 0) : 0;
  const draftMax = draft && draft.maxPrice.trim() !== "" ? Number(draft.maxPrice) : null;
  const maxTooLow = draftMax !== null && Number.isFinite(draftMax) && draftMax < draftPrice;

  const submit = () => {
    if (!draft) return;
    if (maxTooLow) {
      toast.error("The estimate up to cannot be lower than the starting price");
      return;
    }
    const payload = {
      name: draft.name.trim(),
      category: draft.category.trim(),
      description: draft.description || null,
      features: draft.features || null,
      priceMinor: Math.round(Number(draft.price || 0) * 100),
      priceMaxMinor: draft.maxPrice ? Math.round(Number(draft.maxPrice) * 100) : null,
      priceMaxOpen: draft.maxOpen,
      priceNote: draft.note || null,
      billing: draft.billing,
      interval: draft.interval || null,
      active: draft.active,
    };
    if (draft.id) save.mutate({ id: draft.id, ...payload });
    else create.mutate(payload);
  };

  if (query.isLoading) return <Loading label="Loading service catalogue" />;
  if (query.error) {
    return <Empty icon={<Package size={18} />} title="Catalogue unavailable" description={query.error.message} action={<Button onClick={() => void query.refetch()}>Try again</Button>} />;
  }

  return (
    <>
      <PageHeader
        eyebrow="Pricing"
        title="Service catalogue"
        description="The prices AgentPlus quotes from. Edit any price here — new invoices and projects pick it up immediately."
        actions={
          canEdit ? (
            <>
              <ActionMenu
                items={[
                  { label: "Create quotation", icon: <FileText size={14} />, onSelect: () => navigate("/documents?new=quotation") },
                  ...(legacy.data?.canCleanup && (legacy.data.rows.length ?? 0) > 0
                    ? [{ label: `Tidy catalogue (${legacy.data.rows.length})`, icon: <Trash2 size={14} />, onSelect: () => setTidyOpen(true) }]
                    : []),
                ]}
              />
              <Button variant="primary" icon={<Plus size={14} />} onClick={() => setDraft({ ...emptyDraft })}>Add service</Button>
            </>
          ) : undefined
        }
      />

      <div className="bx-toolbar" style={{ marginBottom: 12, padding: 0, border: 0, background: "transparent" }}>
        <div className="bx-search" style={{ width: 320 }}>
          <Search size={14} />
          <Input placeholder="Search services…" value={term} onChange={event => setTerm(event.target.value)} />
        </div>
        <Select value={category} onChange={event => setCategory(event.target.value)} style={{ width: 260 }}>
          <option value="">All service categories</option>
          {categories.map(item => <option key={item} value={item}>{item}</option>)}
        </Select>
      </div>

      {filtered.length === 0 ? (
        <Card>
          <Empty icon={<Package size={18} />} title={rows.length === 0 ? "Catalogue is empty" : "No services match"} description={rows.length === 0 ? "Add your first service and price so quoting is accurate." : "Clear the search or pick another category."} />
        </Card>
      ) : (
        grouped.map(([group, services]) => (
          <section key={group} style={{ marginBottom: 18 }}>
            <div className="bx-section-head">
              <h3>{group}</h3>
              <span>{services.length} service{services.length === 1 ? "" : "s"}</span>
            </div>
            <div className="bx-grid bx-grid-3">
              {services.map(service => (
                <article className="bx-svcard" key={service.id}>
                  <div className="bx-svcard-top">
                    <span className="bx-service-icon"><Package size={15} /></span>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <b>{service.name}</b>
                        {!service.active && <Badge tone="slate">Archived</Badge>}
                      </div>
                      <StatusBadge status={service.billing} label={BILLING.find(option => option.value === service.billing)?.label ?? service.billing} />
                    </div>
                    {canEdit && (
                      <button
                        className="bx-icon-btn"
                        aria-label="Edit service"
                        onClick={() => setDraft({
                          id: service.id,
                          name: service.name,
                          category: service.category,
                          description: service.description ?? "",
                          price: (service.priceMinor / 100).toFixed(2),
                          maxPrice: service.priceMaxMinor ? (service.priceMaxMinor / 100).toFixed(2) : "",
                          maxOpen: service.priceMaxOpen,
                          note: service.priceNote ?? "",
                          features: service.features ?? "",
                          billing: service.billing,
                          interval: service.interval ?? "",
                          active: service.active,
                        })}
                      >
                        <Pencil size={13} />
                      </button>
                    )}
                  </div>
                  <p className="bx-svcard-copy">{service.description || "No description yet."}</p>
                  <div className="bx-service-price">
                    <span className="bx-price-kicker">Starting from</span>
                    <b>{priceMoney(service.priceMinor)}</b>
                    {service.priceMaxMinor ? (
                      <span className="bx-price-range">
                        {priceMoney(service.priceMinor)}–{priceMoney(service.priceMaxMinor)}
                        {service.priceMaxOpen ? "+" : ""}
                        {service.billing === "one_time" ? " project estimate" : ` ${cadence(service.interval)}`}
                      </span>
                    ) : (
                      <span className="bx-price-range">
                        {service.billing === "one_time" ? "one-time project · final quote after consultation" : cadence(service.interval)}
                      </span>
                    )}
                    {service.priceNote && <small className="bx-price-note">{service.priceNote}</small>}
                  </div>
                  {service.features && (
                    <ul className="bx-feature-list">
                      {service.features.split(" · ").slice(0, 6).map(feature => (
                        <li key={feature}>{feature}</li>
                      ))}
                      {service.features.split(" · ").length > 6 && (
                        <li className="bx-feature-more">+{service.features.split(" · ").length - 6} more deliverables</li>
                      )}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))
      )}

      {tidyOpen && legacy.data && (
        <Modal
          title="Tidy the catalogue"
          subtitle="One-time cleanup of the old zero-price placeholder services. Nothing happens automatically."
          onClose={() => setTidyOpen(false)}
          footer={
            <>
              <Button onClick={() => setTidyOpen(false)}>Cancel</Button>
              <Button
                variant="danger"
                loading={cleanup.isPending}
                disabled={legacy.data.rows.every(row => row.inUse)}
                onClick={() => cleanup.mutate()}
              >
                Remove {legacy.data.rows.filter(row => !row.inUse).length} unused
              </Button>
            </>
          }
        >
          <p className="bx-muted">
            These rows came from the first placeholder catalogue: no price, no description. Only the ones nothing points at are
            removed; anything linked to a project or payment stays and is listed as in use.
          </p>
          <ul className="bx-simple-list">
            {legacy.data.rows.map(row => (
              <li key={row.id}>
                <span>{row.name}</span>
                <Badge tone={row.inUse ? "amber" : "slate"}>{row.inUse ? "In use — kept" : "Will be removed"}</Badge>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {draft && (
        <Modal
          title={draft.id ? "Edit service" : "Add service"}
          subtitle="Prices are stored per workspace and editable at any time."
          onClose={() => setDraft(null)}
          footer={
            <>
              <Button onClick={() => setDraft(null)}>Cancel</Button>
              <Button variant="primary" loading={save.isPending || create.isPending} disabled={!draft.name.trim() || maxTooLow} onClick={submit}>
                {draft.id ? "Save service" : "Add service"}
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Service name *" className="full"><Input value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} placeholder="AI customer support agent" /></Field>
            <Field label="Category">
              <Input value={draft.category} onChange={event => setDraft({ ...draft, category: event.target.value })} list="service-categories" />
              <datalist id="service-categories">
                {categories.map(item => <option key={item} value={item} />)}
              </datalist>
            </Field>
            <Field label="Billing">
              <Select value={draft.billing} onChange={event => setDraft({ ...draft, billing: event.target.value as typeof draft.billing })}>
                {BILLING.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Select>
            </Field>
            <Field label="Starting price (USD) *"><Input type="number" min="0" step="0.01" value={draft.price} onChange={event => setDraft({ ...draft, price: event.target.value })} placeholder="0.00" /></Field>
            <Field
              label="Estimate up to (USD)"
              hint={
                maxTooLow
                  ? "Must be at least the starting price."
                  : "Leave empty when only a starting price is published."
              }
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Input
                  type="number"
                  min={draft.price || "0"}
                  step="0.01"
                  value={draft.maxPrice}
                  aria-invalid={maxTooLow || undefined}
                  onChange={event => setDraft({ ...draft, maxPrice: event.target.value })}
                  placeholder="0.00"
                />
                <label className="bx-switch-row" style={{ whiteSpace: "nowrap" }}>
                  <input type="checkbox" checked={draft.maxOpen} onChange={event => setDraft({ ...draft, maxOpen: event.target.checked })} />
                  open-ended +
                </label>
              </div>
              {maxTooLow && <small className="bx-field-error">The estimate up to cannot be lower than the starting price.</small>}
            </Field>
            <Field label="Billing interval" hint="e.g. monthly, quarterly, annual"><Input value={draft.interval} onChange={event => setDraft({ ...draft, interval: event.target.value })} /></Field>
            <Field label="Local planning note" hint="Shown under the price, e.g. ≈ KSh 25,000 planning equivalent."><Input value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} /></Field>
            <Field label="Intro copy" className="full"><Textarea value={draft.description} onChange={event => setDraft({ ...draft, description: event.target.value })} placeholder="Who the plan is for and what sets the final price…" /></Field>
            <Field label="Deliverables" className="full" hint="Separate each deliverable with · so it renders as a list."><Textarea value={draft.features} onChange={event => setDraft({ ...draft, features: event.target.value })} placeholder="Up to 5 pages · Responsive design · Contact form…" /></Field>
            <Field label="Availability" className="full">
              <label className="bx-switch-row">
                <input type="checkbox" checked={draft.active} onChange={event => setDraft({ ...draft, active: event.target.checked })} />
                <span>Available for quoting</span>
              </label>
            </Field>
          </div>
        </Modal>
      )}
    </>
  );
}
