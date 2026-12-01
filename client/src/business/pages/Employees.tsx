import { useMemo, useState } from "react";
import { Plus, Search, UserX } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, Select, StatusBadge } from "../ui";

export default function Employees() {
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const employees = trpc.employees.list.useQuery({ search: "" });
  const departments = trpc.departments.list.useQuery();
  const team = trpc.business.team.list.useQuery();
  const managers = trpc.employees.eligibleManagers.useQuery();

  const create = trpc.employees.create.useMutation({ onSuccess: () => void employees.refetch() });
  const update = trpc.employees.update.useMutation({ onSuccess: () => void employees.refetch() });
  const deactivate = trpc.employees.deactivate.useMutation({ onSuccess: () => void employees.refetch() });

  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<any>(null);

  const [form, setForm] = useState<any>({ userId: "", employeeCode: "", phone: "", departmentId: "", jobTitle: "", reportingManagerUserId: "", dateJoined: "", employmentStatus: "active" });

  const resetForm = () => setForm({ userId: "", employeeCode: "", phone: "", departmentId: "", jobTitle: "", reportingManagerUserId: "", dateJoined: "", employmentStatus: "active" });

  const openCreate = () => { resetForm(); setCreating(true); };
  const openEdit = (e: any) => {
    setForm({
      userId: e.userId,
      employeeCode: e.employeeCode ?? "",
      phone: e.phone ?? "",
      departmentId: e.departmentId ? String(e.departmentId) : "",
      jobTitle: e.jobTitle ?? "",
      reportingManagerUserId: e.reportingManagerUserId ? String(e.reportingManagerUserId) : "",
      dateJoined: e.dateJoined ?? "",
      employmentStatus: e.employmentStatus ?? "active",
    });
    setEditing(e);
  };

  const q = trpc.employees.list.useQuery({
    search: search || undefined,
    departmentId: deptFilter ? Number(deptFilter) : undefined,
    status: (statusFilter || undefined) as any,
  });

  const rows = q.data ?? [];

  const submitCreate = async () => {
    if (!form.userId) return;
    await create.mutateAsync({
      userId: Number(form.userId),
      employeeCode: form.employeeCode || null,
      phone: form.phone || null,
      departmentId: form.departmentId ? Number(form.departmentId) : null,
      jobTitle: form.jobTitle || null,
      reportingManagerUserId: form.reportingManagerUserId ? Number(form.reportingManagerUserId) : null,
      dateJoined: form.dateJoined || null,
      employmentStatus: form.employmentStatus,
    });
    setCreating(false);
    resetForm();
  };

  const submitEdit = async () => {
    if (!editing) return;
    await update.mutateAsync({
      id: editing.id,
      employeeCode: form.employeeCode || null,
      phone: form.phone || null,
      departmentId: form.departmentId ? Number(form.departmentId) : null,
      jobTitle: form.jobTitle || null,
      reportingManagerUserId: form.reportingManagerUserId ? Number(form.reportingManagerUserId) : null,
      dateJoined: form.dateJoined || null,
      employmentStatus: form.employmentStatus,
    });
    setEditing(null);
    resetForm();
  };

  const canManage = session.data?.permissions?.employees && (session.data.role === "owner" || session.data.role === "admin");

  return (
    <div className="bx-page">
      <div className="bx-page-head">
        <div>
          <span className="bx-eyebrow">HR</span>
          <h1>Employees</h1>
          <p>Employee directory, profiles and status.</p>
        </div>
        <div className="bx-page-actions">
          {canManage && <Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>Add employee</Button>}
        </div>
      </div>

      <Card>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 200, position: "relative" }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--bx-faint)" }} />
            <Input placeholder="Search name, email, code, title…" value={search} onChange={e => setSearch(e.target.value)} style={{ paddingLeft: 32 }} />
          </div>
          <Select value={deptFilter} onChange={e => setDeptFilter(e.target.value)} style={{ width: 180 }}>
            <option value="">All departments</option>
            {(departments.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </Select>
          <Select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ width: 160 }}>
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="on_leave">On leave</option>
          </Select>
        </div>
      </Card>

      {q.isLoading && <Loading label="Loading employees" />}
      {!q.isLoading && rows.length === 0 && (
        <Empty title="No employees found" description="Add an employee profile to get started." />
      )}

      {rows.length > 0 && (
        <Card flush>
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Name</th><th>Code</th><th>Title</th><th>Department</th><th>Status</th><th style={{ width: 120 }}>Actions</th></tr></thead>
              <tbody>
                {rows.map((e: any) => (
                  <tr key={e.id}>
                    <td><b>{e.name}</b><br /><small className="bx-muted">{e.email}</small></td>
                    <td>{e.employeeCode ?? "—"}</td>
                    <td>{e.jobTitle ?? "—"}</td>
                    <td>{e.departmentName ?? "—"}</td>
                    <td><StatusBadge status={e.employmentStatus} /></td>
                    <td>
                      {canManage && (
                        <div style={{ display: "flex", gap: 6 }}>
                          <Button size="sm" onClick={() => openEdit(e)}>Edit</Button>
                          {e.employmentStatus !== "inactive" && <Button size="sm" variant="danger" icon={<UserX size={12} />} onClick={() => { if (confirm("Deactivate?")) void deactivate.mutateAsync({ id: e.id }); }}>Deactivate</Button>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {creating && (
        <Modal title="Add employee" onClose={() => { setCreating(false); resetForm(); }} wide footer={<><Button onClick={() => { setCreating(false); resetForm(); }}>Cancel</Button><Button variant="primary" loading={create.isPending} onClick={() => void submitCreate()}>Add</Button></>}>
          <Field label="User (workspace member)">
            <Select value={form.userId} onChange={e => setForm({ ...form, userId: e.target.value })}>
              <option value="">Select member…</option>
              {(team.data ?? []).map((m: any) => <option key={m.userId ?? m.id} value={m.userId ?? m.id}>{m.name ?? m.email} · {m.role}</option>)}
            </Select>
          </Field>
          <Field label="Employee code"><Input value={form.employeeCode} onChange={e => setForm({ ...form, employeeCode: e.target.value })} /></Field>
          <Field label="Phone"><Input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Job title"><Input value={form.jobTitle} onChange={e => setForm({ ...form, jobTitle: e.target.value })} /></Field>
          <Field label="Department">
            <Select value={form.departmentId} onChange={e => setForm({ ...form, departmentId: e.target.value })}>
              <option value="">Unassigned</option>
              {(departments.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Reporting manager">
            <Select value={form.reportingManagerUserId} onChange={e => setForm({ ...form, reportingManagerUserId: e.target.value })}>
              <option value="">None</option>
              {(managers.data ?? []).map((m: any) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label="Date joined"><Input type="date" value={form.dateJoined} onChange={e => setForm({ ...form, dateJoined: e.target.value })} /></Field>
          <Field label="Status">
            <Select value={form.employmentStatus} onChange={e => setForm({ ...form, employmentStatus: e.target.value })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="on_leave">On leave</option>
            </Select>
          </Field>
        </Modal>
      )}
      {editing && (
        <Modal title="Edit employee" onClose={() => { setEditing(null); resetForm(); }} wide footer={<><Button onClick={() => { setEditing(null); resetForm(); }}>Cancel</Button><Button variant="primary" loading={update.isPending} onClick={() => void submitEdit()}>Save</Button></>}>
          <Field label="Employee code"><Input value={form.employeeCode} onChange={e => setForm({ ...form, employeeCode: e.target.value })} /></Field>
          <Field label="Phone"><Input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Job title"><Input value={form.jobTitle} onChange={e => setForm({ ...form, jobTitle: e.target.value })} /></Field>
          <Field label="Department">
            <Select value={form.departmentId} onChange={e => setForm({ ...form, departmentId: e.target.value })}>
              <option value="">Unassigned</option>
              {(departments.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
          </Field>
          <Field label="Reporting manager">
            <Select value={form.reportingManagerUserId} onChange={e => setForm({ ...form, reportingManagerUserId: e.target.value })}>
              <option value="">None</option>
              {(managers.data ?? []).map((m: any) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
            </Select>
          </Field>
          <Field label="Date joined"><Input type="date" value={form.dateJoined} onChange={e => setForm({ ...form, dateJoined: e.target.value })} /></Field>
          <Field label="Status">
            <Select value={form.employmentStatus} onChange={e => setForm({ ...form, employmentStatus: e.target.value })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="on_leave">On leave</option>
            </Select>
          </Field>
        </Modal>
      )}
    </div>
  );
}