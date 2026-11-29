import { useState } from "react";
import { LogIn, LogOut } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { shortDate } from "../format";
import { Badge, Button, Card, Empty, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Textarea } from "../ui";

const LEAVE_TYPE_LABELS: Record<string, string> = {
  annual: "Annual",
  sick: "Sick",
  personal: "Personal",
  unpaid: "Unpaid",
};

const TIME = { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" } as const;

function clock(value: string | Date): string {
  return new Date(value).toLocaleTimeString("en-GB", TIME);
}

function hoursBetween(start: string | Date, end: string | Date): number {
  return Math.round(((new Date(end).getTime() - new Date(start).getTime()) / 3_600_000) * 100) / 100;
}

export default function People() {
  const utils = trpc.useUtils();
  const session = trpc.business.session.useQuery();
  const constants = trpc.people.constants.useQuery();
  const today = trpc.people.attendance.today.useQuery();
  const recent = trpc.people.attendance.recent.useQuery({ limit: 14 });
  const mine = trpc.people.leave.mine.useQuery();

  const [leaveForm, setLeaveForm] = useState({ type: "annual", startDate: "", endDate: "", reason: "" });
  const [deciding, setDeciding] = useState<{ id: number; note: string } | null>(null);
  const [attendanceDate, setAttendanceDate] = useState<string>("");

  const isManager =
    session.data?.role === "owner" || session.data?.role === "admin" || session.data?.role === "project_manager";

  const team = trpc.people.attendance.team.useQuery(
    { date: attendanceDate || undefined },
    { enabled: isManager }
  );
  const queue = trpc.people.leave.queue.useQuery({ status: "pending" }, { enabled: isManager });

  const checkIn = trpc.people.attendance.checkIn.useMutation({
    onSuccess: async () => {
      toast.success("Checked in");
      await Promise.all([
        utils.people.attendance.today.invalidate(),
        utils.people.attendance.recent.invalidate(),
        utils.people.attendance.team.invalidate(),
      ]);
    },
    onError: error => toast.error(error.message),
  });
  const checkOut = trpc.people.attendance.checkOut.useMutation({
    onSuccess: async data => {
      toast.success(`Checked out · ${data.hours}h`);
      await Promise.all([
        utils.people.attendance.today.invalidate(),
        utils.people.attendance.recent.invalidate(),
        utils.people.attendance.team.invalidate(),
      ]);
    },
    onError: error => toast.error(error.message),
  });
  const requestLeave = trpc.people.leave.request.useMutation({
    onSuccess: async () => {
      toast.success("Leave request submitted");
      setLeaveForm({ type: "annual", startDate: "", endDate: "", reason: "" });
      await Promise.all([utils.people.leave.mine.invalidate(), utils.people.leave.queue.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const decideLeave = trpc.people.leave.decide.useMutation({
    onSuccess: async () => {
      toast.success("Decision saved");
      setDeciding(null);
      await Promise.all([utils.people.leave.queue.invalidate(), utils.people.leave.mine.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const cancelLeave = trpc.people.leave.cancel.useMutation({
    onSuccess: async () => {
      toast.success("Request cancelled");
      await utils.people.leave.mine.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  if (today.isLoading) return <Loading label="Loading people" />;

  const record = today.data?.record ?? null;
  const hours = today.data?.hours ?? null;

  return (
    <>
      <PageHeader
        eyebrow="People & attendance"
        title="People"
        description="Check in, track hours, and manage leave — all times in Africa/Nairobi."
      />

      <div className="bx-grid bx-grid-2">
        <Card title="Today's attendance" subtitle={today.data ? `${today.data.date} · ${today.data.timeZone}` : ""}>
          {record ? (
            <div style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Badge tone="green">Checked in</Badge>
                <span className="bx-muted" style={{ fontSize: 12 }}>at {clock(record.checkInAt)}</span>
                {record.checkOutAt ? <Badge tone="blue">Checked out · {hours}h</Badge> : <Badge tone="amber">Still in</Badge>}
              </div>
              {!record.checkOutAt && (
                <Button variant="primary" icon={<LogOut size={14} />} loading={checkOut.isPending} onClick={() => checkOut.mutate()}>
                  Check out
                </Button>
              )}
            </div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              <p className="bx-muted" style={{ fontSize: 12 }}>You have not checked in today.</p>
              <Button variant="primary" icon={<LogIn size={14} />} loading={checkIn.isPending} onClick={() => checkIn.mutate({})}>
                Check in
              </Button>
            </div>
          )}
        </Card>

        <Card title="Recent attendance" subtitle="Your last 14 days">
          {recent.isLoading ? (
            <Loading label="Loading" />
          ) : recent.data?.length ? (
            <div className="bx-table-wrap">
              <table className="bx-table">
                <thead>
                  <tr><th>Date</th><th>Check in</th><th>Check out</th><th>Hours</th></tr>
                </thead>
                <tbody>
                  {recent.data.map(row => (
                    <tr key={row.id}>
                      <td>{shortDate(row.businessDate)}</td>
                      <td>{clock(row.checkInAt)}</td>
                      <td>{row.checkOutAt ? clock(row.checkOutAt) : "—"}</td>
                      <td className="num">{row.checkOutAt ? hoursBetween(row.checkInAt, row.checkOutAt) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No attendance yet" description="Check in to start tracking your hours." />
          )}
        </Card>
      </div>

      <div className="bx-grid bx-grid-2" style={{ marginTop: 16 }}>
        <Card title="Request leave" subtitle="Submit a request for manager approval">
          <div className="bx-form-grid">
            <Field label="Type">
              <Select value={leaveForm.type} onChange={e => setLeaveForm({ ...leaveForm, type: e.target.value })}>
                {(constants.data?.leaveTypes ?? ["annual", "sick", "personal", "unpaid"]).map(type => (
                  <option key={type} value={type}>{LEAVE_TYPE_LABELS[type] ?? type}</option>
                ))}
              </Select>
            </Field>
            <Field label="Start date">
              <Input type="date" value={leaveForm.startDate} onChange={e => setLeaveForm({ ...leaveForm, startDate: e.target.value })} />
            </Field>
            <Field label="End date">
              <Input type="date" value={leaveForm.endDate} onChange={e => setLeaveForm({ ...leaveForm, endDate: e.target.value })} />
            </Field>
            <Field label="Reason">
              <Textarea value={leaveForm.reason} onChange={e => setLeaveForm({ ...leaveForm, reason: e.target.value })} placeholder="Why you need leave…" />
            </Field>
          </div>
          <div style={{ marginTop: 12 }}>
            <Button
              variant="primary"
              loading={requestLeave.isPending}
              disabled={!leaveForm.startDate || !leaveForm.endDate || leaveForm.reason.trim().length < 3}
              onClick={() =>
                requestLeave.mutate({
                  type: leaveForm.type as "annual" | "sick" | "personal" | "unpaid",
                  startDate: leaveForm.startDate,
                  endDate: leaveForm.endDate,
                  reason: leaveForm.reason,
                })
              }
            >
              Submit request
            </Button>
          </div>
        </Card>

        <Card title="My leave requests" subtitle="Your history">
          {mine.isLoading ? (
            <Loading label="Loading" />
          ) : mine.data?.length ? (
            <div className="bx-table-wrap">
              <table className="bx-table">
                <thead><tr><th>Type</th><th>Dates</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {mine.data.map(row => (
                    <tr key={row.id}>
                      <td>{LEAVE_TYPE_LABELS[row.type] ?? row.type}</td>
                      <td>{shortDate(row.startDate)} → {shortDate(row.endDate)}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td className="right">
                        {row.status === "pending" && (
                          <Button size="sm" onClick={() => cancelLeave.mutate({ id: row.id })} loading={cancelLeave.isPending}>Cancel</Button>
                        )}
                        {row.decisionNote && <small className="bx-muted" title={row.decisionNote}>note</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="No leave requests" description="Submit your first request above." />
          )}
        </Card>
      </div>

      {isManager && (
        <>
          <div style={{ marginTop: 24 }}>
            <PageHeader eyebrow="Manager view" title="Team attendance" description="Who checked in, and for how long." />
          </div>
          <Card
            title="Attendance by date"
            subtitle={attendanceDate || "Today"}
            actions={<Input type="date" value={attendanceDate} onChange={e => setAttendanceDate(e.target.value)} />}
          >
            {team.isLoading ? (
              <Loading label="Loading" />
            ) : team.data?.length ? (
              <div className="bx-table-wrap">
                <table className="bx-table">
                  <thead><tr><th>Member</th><th>Role</th><th>Check in</th><th>Check out</th><th>Hours</th></tr></thead>
                  <tbody>
                    {team.data.map(row => (
                      <tr key={row.id}>
                        <td>
                          <div className="bx-row-title">
                            <b>{row.name}</b>
                            <small>{row.email}</small>
                          </div>
                        </td>
                        <td><StatusBadge status={row.role} label={row.title ?? row.role} /></td>
                        <td>{clock(row.checkInAt)}</td>
                        <td>{row.checkOutAt ? clock(row.checkOutAt) : "—"}</td>
                        <td className="num">{row.hours ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No check-ins" description="No one has checked in for this date." />
            )}
          </Card>

          <div style={{ marginTop: 24 }}>
            <PageHeader eyebrow="Manager view" title="Leave queue" description="Pending requests awaiting a decision." />
          </div>
          <Card title="Requests" subtitle={`${queue.data?.length ?? 0} pending`}>
            {queue.isLoading ? (
              <Loading label="Loading" />
            ) : queue.data?.length ? (
              <div className="bx-table-wrap">
                <table className="bx-table">
                  <thead><tr><th>Member</th><th>Type</th><th>Dates</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {queue.data.map(row => (
                      <tr key={row.id}>
                        <td>
                          <div className="bx-row-title">
                            <b>{row.name}</b>
                            <small>{row.title ?? row.role}</small>
                          </div>
                        </td>
                        <td>{LEAVE_TYPE_LABELS[row.type] ?? row.type}</td>
                        <td>{shortDate(row.startDate)} → {shortDate(row.endDate)}</td>
                        <td><StatusBadge status={row.status} /></td>
                        <td className="right">
                          {row.status === "pending" && (
                            <Button size="sm" onClick={() => setDeciding({ id: row.id, note: "" })}>Review</Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty title="No pending requests" description="Nothing to review right now." />
            )}
          </Card>
        </>
      )}

      {deciding && (
        <Modal
          title="Review leave request"
          subtitle="Approve or decline with an optional note."
          onClose={() => setDeciding(null)}
          footer={
            <>
              <Button onClick={() => setDeciding(null)}>Cancel</Button>
              <Button variant="danger" loading={decideLeave.isPending} onClick={() => decideLeave.mutate({ id: deciding.id, status: "declined", note: deciding.note || undefined })}>Decline</Button>
              <Button variant="primary" loading={decideLeave.isPending} onClick={() => decideLeave.mutate({ id: deciding.id, status: "approved", note: deciding.note || undefined })}>Approve</Button>
            </>
          }
        >
          <Field label="Decision note">
            <Textarea value={deciding.note} onChange={e => setDeciding({ ...deciding, note: e.target.value })} placeholder="Optional note to the requester…" />
          </Field>
        </Modal>
      )}
    </>
  );
}
