import { useState } from "react";
import { Plus, Search, UserX } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, Select, StatusBadge } from "../ui";

const NEW_PERSON = "__new";

const emptyForm = () => ({
  userId: "",
  name: "",
  email: "",
  employeeCode: "",
  phone: "",
  departmentId: "",
  jobTitle: "",
  reportingManagerUserId: "",
  dateJoined: "",
  employmentStatus: "active",
});

export default function Employees() {
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const departments = trpc.departments.list.useQuery();
  const members = trpc.employees.members.useQuery();
  const managers = trpc.employees.eligibleManagers.useQuery();

  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<any>(null);

  const [form, setForm] = useState<any>(emptyForm());

  const resetForm = () => setForm(emptyForm());

  const list = trpc.employees.list.useQuery({
    search: search || undefined,
    departmentId: deptFilter ? Number(deptFilter) : undefined,
    status: (statusFilter || undefined) as any,
  });

  const refresh = async () => {
    await Promise.all([
      utils.employees.list.invalidate(),
      utils.employees.members.invalidate(),
      utils.business.dashboard.invalidate(),
    ]);
  };

  const create = trpc.employees.create.useMutation({
    onSuccess: async () => {
      toast.success("Employee added");
      await refresh();
    },
    onError: error => toast.error(error.message),
  });
  const update = trpc.employees.update.useMutation({
    onSuccess: async () => {
      toast.success("Employee updated");
      await refresh();
    },
    onError: error => toast.error(error.message),
  });
  const deactivate = trpc.employees.deactivate.useMutation({
    onSuccess: async () => {
      toast.success("Employee deactivated");
      await refresh();
    },
    onError: error => toast.error(error.message),
  });

  const openCreate = () => { resetForm(); setCreating(true); };
  const openEdit = (e: any) => {
    setForm({
      userId: String(e.userId),
      name: "",
      email: "",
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

  const rows = list.data ?? [];

  const submitCreate = async () => {
    if (!form.userId) {
      toast.error("Choose an existing member, or add someone new");
      return;
    }
    const details = {
      employeeCode: form.employeeCode || null,
      phone: form.phone || null,
      departmentId: form.departmentId ? Number(form.departmentId) : null,
      jobTitle: form.jobTitle || null,
      reportingManagerUserId: form.reportingManagerUserId ? Number(form.reportingManagerUserId) : null,
      dateJoined: form.dateJoined || null,
      employmentStatus: form.employmentStatus,
    };
    try {
      if (form.userId === NEW_PERSON) {
        if (!form.name.trim() || !form.email.trim()) {
          toast.error("Enter the new employee's name and email");
          return;
        }
        await create.mutateAsync({ ...details, name: form.name.trim(), email: form.email.trim() });
      } else {
        await create.mutateAsync({ ...details, userId: Number(form.userId) });
      }
      setCreating(false);
      resetForm();
    } catch {
      // The mutation's onError already showed the reason.
    }
  };

  const submitEdit = async () => {
    if (!editing) return;
    try {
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
    } catch {
      // The mutation's onError already showed the reason.
    }
  };

  const role = session.data?.role;
  // Employees is view-only for managers; only the owner and administrators change records.
  const canManage = Boolean(session.data?.permissions?.employees) && (role === "owner" || role === "admin");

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

      {list.isLoading && <Loading label="Loading employees" />}
      {!list.isLoading && rows.length === 0 && (
        <Empty
          title="No employees found"
          description={canManage ? "Add an employee profile to get started." : "Managers have view-only access. Ask the owner or an administrator to add employee profiles."}
          action={canManage ? <Button variant="primary" icon={<Plus size={14} />} onClick={openCreate}>Add employee</Button> : undefined}
        />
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
                          {e.employmentStatus !== "inactive" && <Button size="sm" variant="danger" icon={<UserX size={12} />} onClick={() => { if (confirm("Deactivate?")) void deactivate.mutateAsync({ id: e.id }).catch(() => {}); }}>Deactivate</Button>}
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
          <Field label="Who is this employee?">
            <Select value={form.userId} onChange={e => setForm({ ...form, userId: e.target.value })}>
              <option value="">Select…</option>
              <option value={NEW_PERSON}>＋ Someone new (add by name and email)</option>
              {(members.data ?? []).map((m: any) => <option key={m.userId} value={m.userId}>{m.name} · {m.role}</option>)}
            </Select>
          </Field>
          {form.userId === NEW_PERSON && (
            <>
              <Field label="Full name"><Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. Mary Wanjiku" /></Field>
              <Field label="Work email"><Input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} placeholder="name@company.com" /></Field>
              <p className="bx-muted" style={{ marginTop: -6, marginBottom: 10, fontSize: 12 }}>
                They join the workspace as staff and can sign in later with this email, keeping this profile.
              </p>
            </>
          )}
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
