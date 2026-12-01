import { useMemo, useState } from "react";
import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, Select } from "../ui";

export default function Departments() {
  const utils = trpc.useUtils();
  const departments = trpc.departments.list.useQuery();
  const managers = trpc.departments.eligibleManagers.useQuery();
  const create = trpc.departments.create.useMutation({ onSuccess: () => { void departments.refetch(); void utils.departments.list.invalidate(); } });
  const update = trpc.departments.update.useMutation({ onSuccess: () => void departments.refetch() });
  const remove = trpc.departments.delete.useMutation({ onSuccess: () => void departments.refetch() });

  const [editing, setEditing] = useState<any>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [managerId, setManagerId] = useState("");

  const openCreate = () => { setName(""); setManagerId(""); setCreating(true); };
  const openEdit = (d: any) => { setName(d.name); setManagerId(d.managerUserId ? String(d.managerUserId) : ""); setEditing(d); };
  const submitCreate = async () => {
    if (!name.trim()) return;
    await create.mutateAsync({ name: name.trim(), managerUserId: managerId ? Number(managerId) : undefined });
    setCreating(false);
  };
  const submitEdit = async () => {
    if (!editing) return;
    await update.mutateAsync({ id: editing.id, name: name.trim(), managerUserId: managerId ? Number(managerId) : null });
    setEditing(null);
  };

  const rows = departments.data ?? [];

  return (
    <div className="bx-page">
      <div className="bx-page-head">
        <div>
          <span className="bx-eyebrow">HR</span>
          <h1>Departments</h1>
          <p>Create departments, assign managers and view members.</p>
        </div>
        <div className="bx-page-actions">
          <Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>New department</Button>
        </div>
      </div>

      {departments.isLoading && <Loading label="Loading departments" />}
      {!departments.isLoading && rows.length === 0 && (
        <Empty icon={<Building2 size={18} />} title="No departments yet" description="Create a department to organize employees and tasks." action={<Button variant="primary" onClick={openCreate}>New department</Button>} />
      )}

      {rows.length > 0 && (
        <Card title="Departments" subtitle={`${rows.length} in this workspace`} flush>
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead>
                <tr><th>Name</th><th>Manager</th><th style={{ width: 120 }}>Actions</th></tr>
              </thead>
              <tbody>
                {rows.map((d: any) => (
                  <tr key={d.id}>
                    <td><b>{d.name}</b></td>
                    <td>{d.managerName ?? <span className="bx-muted">Unassigned</span>}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <Button size="sm" icon={<Pencil size={12} />} onClick={() => openEdit(d)}>Edit</Button>
                        <Button size="sm" variant="danger" icon={<Trash2 size={12} />} onClick={() => { if (confirm(`Delete ${d.name}?`)) void remove.mutateAsync({ id: d.id }); }}>Delete</Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {creating && (
        <Modal title="New department" onClose={() => setCreating(false)} footer={<><Button onClick={() => setCreating(false)}>Cancel</Button><Button variant="primary" loading={create.isPending} onClick={() => void submitCreate()}>Create</Button></>}>
          <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Operations" /></Field>
          <Field label="Manager">
            <Select value={managerId} onChange={e => setManagerId(e.target.value)}>
              <option value="">Unassigned</option>
              {(managers.data ?? []).map((m: any) => <option key={m.userId} value={m.userId}>{m.name} · {m.role}</option>)}
            </Select>
          </Field>
        </Modal>
      )}
      {editing && (
        <Modal title="Edit department" onClose={() => setEditing(null)} footer={<><Button onClick={() => setEditing(null)}>Cancel</Button><Button variant="primary" loading={update.isPending} onClick={() => void submitEdit()}>Save</Button></>}>
          <Field label="Name"><Input value={name} onChange={e => setName(e.target.value)} /></Field>
          <Field label="Manager">
            <Select value={managerId} onChange={e => setManagerId(e.target.value)}>
              <option value="">Unassigned</option>
              {(managers.data ?? []).map((m: any) => <option key={m.userId} value={m.userId}>{m.name} · {m.role}</option>)}
            </Select>
          </Field>
        </Modal>
      )}
    </div>
  );
}