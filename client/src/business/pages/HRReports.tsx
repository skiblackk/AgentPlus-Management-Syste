import { useMemo, useState } from "react";
import { BarChart3, ClipboardList, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Badge, Button, Card, Empty, Loading, StatusBadge } from "../ui";

const STATUSES = ["not_started", "in_progress", "under_review", "completed", "rejected"];

export default function HRReports() {
  const dept = trpc.hrReports.departmentStats.useQuery();
  const work = trpc.hrReports.employeeWorkload.useQuery();
  const overdue = trpc.hrReports.overdueTasks.useQuery();
  const session = trpc.business.session.useQuery();
  const canManage = session.data?.permissions?.tasks && (session.data.role === "owner" || session.data.role === "admin" || session.data.role === "project_manager");

  const deptRows = dept.data ?? [];
  const workRows = work.data ?? [];
  const overdueRows = overdue.data ?? [];

  const totals = useMemo(() => {
    const t = { total: 0, completed: 0, overdue: 0 };
    for (const r of deptRows) { t.total += r.total; t.completed += r.completed; t.overdue += r.overdue; }
    return t;
  }, [deptRows]);

  return (
    <div className="bx-page">
      <div className="bx-page-head">
        <div>
          <span className="bx-eyebrow">HR</span>
          <h1>HR reports</h1>
          <p>Department task stats, employee workload and overdue work.</p>
        </div>
      </div>

      <div className="bx-stats" style={{ marginBottom: 14 }}>
        <article className="bx-stat"><div className="bx-stat-label">Tasks in scope</div><div className="bx-stat-value">{totals.total}</div></article>
        <article className="bx-stat"><div className="bx-stat-label">Completed</div><div className="bx-stat-value">{totals.completed}</div></article>
        <article className="bx-stat"><span className="bx-stat-accent amber" /><div className="bx-stat-label">Overdue</div><div className="bx-stat-value">{totals.overdue}</div></article>
      </div>

      <Card title="Department task stats" subtitle={`${deptRows.length} departments`} flush>
        {dept.isLoading && <Loading label="Loading" />}
        {!dept.isLoading && deptRows.length === 0 && <Empty icon={<BarChart3 size={18} />} title="No data" description="Create departments and tasks to see stats." />}
        {deptRows.length > 0 && (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Department</th><th className="right">Total</th>{STATUSES.map(s => <th key={s} className="right">{s.replace(/_/g, " ")}</th>)}<th className="right">Overdue</th></tr></thead>
              <tbody>
                {deptRows.map((r: any) => (
                  <tr key={r.departmentId ?? r.departmentName}>
                    <td><b>{r.departmentName}</b></td>
                    <td className="right num">{r.total}</td>
                    {STATUSES.map(s => <td key={s} className="right num">{r.byStatus?.[s] ?? 0}</td>)}
                    <td className="right num" style={{ color: r.overdue > 0 ? "var(--bx-amber)" : undefined, fontWeight: r.overdue > 0 ? 600 : undefined }}>{r.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Employee workload" subtitle={`${workRows.length} employees`} flush className="bx-mt">
        {work.isLoading && <Loading label="Loading" />}
        {!work.isLoading && workRows.length === 0 && <Empty icon={<Users size={18} />} title="No employees" description="Add employee profiles to track workload." />}
        {workRows.length > 0 && (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Employee</th><th>Role / title</th><th>Status</th><th className="right">Total</th>{STATUSES.map(s => <th key={s} className="right">{s.replace(/_/g, " ")}</th>)}<th className="right">Overdue</th></tr></thead>
              <tbody>
                {workRows.map((r: any) => (
                  <tr key={r.userId}>
                    <td><b>{r.name}</b><br /><small className="bx-muted">{r.email}</small></td>
                    <td>{r.jobTitle ?? "—"}</td>
                    <td><StatusBadge status={r.employmentStatus} /></td>
                    <td className="right num">{r.total}</td>
                    {STATUSES.map(s => <td key={s} className="right num">{r.byStatus?.[s] ?? 0}</td>)}
                    <td className="right num" style={{ color: r.overdue > 0 ? "var(--bx-amber)" : undefined, fontWeight: r.overdue > 0 ? 600 : undefined }}>{r.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Overdue tasks" subtitle={`${overdueRows.length} overdue`} flush className="bx-mt">
        {overdue.isLoading && <Loading label="Loading" />}
        {!overdue.isLoading && overdueRows.length === 0 && <Empty icon={<ClipboardList size={18} />} title="Nothing overdue" description="All tasks are on track." />}
        {overdueRows.length > 0 && (
          <div className="bx-table-wrap">
            <table className="bx-table">
              <thead><tr><th>Title</th><th>Assignee</th><th>Department</th><th>Priority</th><th>Status</th><th>Due</th></tr></thead>
              <tbody>
                {overdueRows.map((t: any) => (
                  <tr key={t.id}>
                    <td><b>{t.title}</b></td>
                    <td>{t.assigneeName ?? "Unassigned"}</td>
                    <td>{t.departmentName ?? "—"}</td>
                    <td><StatusBadge status={t.priority} /></td>
                    <td><StatusBadge status={t.status} /></td>
                    <td>{t.dueDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
