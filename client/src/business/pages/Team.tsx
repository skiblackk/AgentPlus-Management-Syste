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
  { value: "staff", label: "Staff member", grants: "Work log and assistant only. No client or financial data." },
] as const;

export default function Team() {
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const query = trpc.business.team.list.useQuery();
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

  if (query.isLoading) return <Loading label="Loading team" />;
  if (query.error) {
    return <Empty icon={<UsersRound size={18} />} title="Team unavailable" description={query.error.message} action={<Button onClick={() => void query.refetch()}>Try again</Button>} />;
  }

  const members = query.data ?? [];
  const isOwner = session.data?.role === "owner";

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
              <p>Project managers and staff never receive revenue, expense or invoice figures from the API — not just hidden in the interface.</p>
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
          <p className="bx-hint">Only an owner can grant owner access, and the workspace always keeps at least one owner.</p>
        </Modal>
      )}
    </>
  );
}
