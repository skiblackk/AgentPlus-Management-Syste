import { useState } from "react";
import { Link } from "wouter";
import { Check, ShieldCheck, UsersRound } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { initials, shortDate } from "../format";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge } from "../ui";

const ROLES = [
  { value: "owner", label: "Owner / Super admin", grants: "Everything, including team roles and owner access." },
  { value: "admin", label: "Administrator", grants: "All business modules, team roles except granting owner." },
  { value: "finance", label: "Finance manager", grants: "Finance, invoices, reports, clients and projects." },
  { value: "project_manager", label: "Project manager", grants: "Clients and projects. No financial figures." },
  { value: "staff", label: "Staff member", grants: "People, messages and assistant only. No client or financial data." },
] as const;

export default function Team() {
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const query = trpc.business.team.list.useQuery();
  const modules = trpc.business.team.modules.useQuery();
  const [editing, setEditing] = useState<{ userId: number; name: string; role: string; title: string } | null>(null);
  const [draft, setDraft] = useState({ role: "staff", title: "" });

  const update = trpc.business.team.update.useMutation({
    onSuccess: async () => {
      toast.success("Team member updated");
      setEditing(null);
      await Promise.all([utils.business.team.list.invalidate(), utils.business.session.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  const toggleAccess = trpc.business.team.access.useMutation({
    onSuccess: async () => {
      toast.success("Access updated");
      await Promise.all([utils.business.team.list.invalidate(), utils.business.session.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });

  if (query.isLoading) return <Loading label="Loading team" />;
  if (query.error) {
    return <Empty icon={<UsersRound size={18} />} title="Team unavailable" description={query.error.message} action={<Button onClick={() => void query.refetch()}>Try again</Button>} />;
  }

  const members = query.data ?? [];
  const isOwner = session.data?.role === "owner";
  const editingMember = editing ? members.find(member => member.userId === editing.userId) : undefined;
  const editingIsOwner = editingMember?.role === "owner";

  return (
    <>
      <PageHeader
        eyebrow="People & access"
        title="Team"
        description="Who works in this workspace, what they can see, and which projects they own."
      />

      <div className="bx-grid bx-grid-2">
        <Card title="Members" subtitle={`${members.length} in this workspace`} flush>
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Member</th><th>Role</th><th>Projects</th><th>Last active</th><th /></tr></thead>
              <tbody>
                {members.map(member => (
                  <tr key={member.id}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                        <span className="bx-avatar sm">{initials(member.name)}</span>
                        <div className="bx-row-title">
                          <b>{member.name ?? "Unnamed member"}{member.userId === session.data?.user.id ? " (you)" : ""}</b>
                          <small>{member.email ?? "No email"}{member.title ? ` · ${member.title}` : ""}</small>
                        </div>
                      </div>
                    </td>
                    <td><StatusBadge status={member.role} label={ROLES.find(role => role.value === member.role)?.label ?? member.role} /></td>
                    <td>
                      {member.projects.length === 0 ? (
                        <span className="bx-muted" style={{ fontSize: 11.5 }}>None assigned</span>
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          {member.projects.slice(0, 3).map(project => (
                            <Link key={project.id} href={`/projects/${project.id}`} className="bx-link" style={{ fontSize: 11.5 }}>{project.name}</Link>
                          ))}
                          {member.projects.length > 3 && <small className="bx-muted">+{member.projects.length - 3} more</small>}
                        </div>
                      )}
                    </td>
                    <td className="num">{member.lastSignedIn ? shortDate(new Date(member.lastSignedIn).toISOString().slice(0, 10)) : "Never"}</td>
                    <td className="right">
                      <Button
                        size="sm"
                        onClick={() => {
                          setEditing({ userId: member.userId, name: member.name ?? member.email ?? "Member", role: member.role, title: member.title ?? "" });
                          setDraft({ role: member.role, title: member.title ?? "" });
                        }}
                      >
                        Manage
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card title="Role permissions" subtitle="Enforced on the server for every request">
          <ul className="bx-roles">
            {ROLES.map(role => (
              <li key={role.value}>
                <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                  <StatusBadge status={role.value} label={role.label} />
                  {(session.data?.role === role.value) && <Badge tone="violet">You</Badge>}
                </div>
                <p>{role.grants}</p>
              </li>
            ))}
          </ul>
          <div className="bx-callout">
            <ShieldCheck size={15} />
            <div>
              <b>Financial data is restricted</b>
              <p>Project managers and staff never receive revenue, expense or invoice figures from the API unless an owner or admin grants finance access.</p>
            </div>
          </div>
        </Card>
      </div>

      {editing && (
        <Modal
          title={`Manage ${editing.name}`}
          subtitle="Changes apply to every request this member makes."
          onClose={() => setEditing(null)}
          footer={
            <>
              <Button onClick={() => setEditing(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={update.isPending}
                disabled={draft.role === "owner" && !isOwner}
                onClick={() => update.mutate({ userId: editing.userId, role: draft.role as "staff", title: draft.title || null })}
              >
                Save access
              </Button>
            </>
          }
        >
          <div className="bx-form-grid">
            <Field label="Role">
              <Select value={draft.role} onChange={event => setDraft({ ...draft, role: event.target.value })}>
                {ROLES.map(role => (
                  <option key={role.value} value={role.value} disabled={role.value === "owner" && !isOwner}>{role.label}</option>
                ))}
              </Select>
            </Field>
            <Field label="Job title"><Input value={draft.title} onChange={event => setDraft({ ...draft, title: event.target.value })} placeholder="Account manager, engineer…" /></Field>
          </div>
          <p className="bx-hint">
            <Check size={12} /> Describe what this role can reach: {ROLES.find(role => role.value === draft.role)?.grants}
          </p>

          <div className="bx-divider" />
          <b style={{ fontSize: 12.5 }}>Module access</b>
          <p className="bx-hint">
            Tick what this member can reach. Toggles apply immediately; unticked modules fall back to the role default shown in the list.
          </p>
          {modules.isLoading ? (
            <Loading label="Loading modules" />
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {(modules.data ?? []).map(module => {
                const allowed = editingMember?.access?.[module.key as keyof NonNullable<typeof editingMember>["access"]] ?? false;
                const startsOn = module.startsOn.includes(draft.role as "staff");
                return (
                  <label
                    key={module.key}
                    className="bx-switch-row"
                    style={{ display: "flex", gap: 9, alignItems: "flex-start", opacity: editingIsOwner ? 0.6 : 1, cursor: editingIsOwner ? "not-allowed" : "pointer" }}
                  >
                    <input
                      type="checkbox"
                      checked={allowed}
                      disabled={editingIsOwner || toggleAccess.isPending}
                      onChange={event => toggleAccess.mutate({ userId: editing!.userId, module: module.key, allowed: event.target.checked })}
                      style={{ marginTop: 2 }}
                    />
                    <span style={{ flex: 1 }}>
                      <b style={{ fontSize: 12 }}>{module.label}</b>
                      {startsOn && <span className="bx-muted" style={{ fontSize: 10.5 }}> · role default</span>}
                      <small className="bx-muted" style={{ display: "block", fontSize: 11 }}>{module.description}</small>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {editingIsOwner && <p className="bx-hint">Owners always hold every module.</p>}
          <p className="bx-hint">Only an owner can grant owner access, and the workspace always keeps at least one owner.</p>
        </Modal>
      )}
    </>
  );
}
