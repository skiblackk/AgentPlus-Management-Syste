import { useState } from "react";
import { AlertTriangle, CheckCircle2, Globe2, KeyRound, RefreshCw, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button, Card, Empty, Field, Input, Loading } from "./ui";
import { countryLabel, relativeTime } from "./format";

const kindLabels: Record<string, string> = {
  visitor: "Visitor",
  order: "Order",
  inquiry: "Inquiry",
  subscriber: "Subscriber",
  notification: "Notification",
};

/**
 * The public site's own admin history: visitors, orders, inquiries, subscribers and notifications,
 * copied into this workspace with the country the site recorded for each one.
 * One shared card, so the website page and the control room show the same records.
 */
export function SiteAdminHistory({ limit = 12, title }: { limit?: number; title?: string }) {
  const utils = trpc.useUtils();
  const history = trpc.site.history.useQuery(undefined, { retry: 0 });
  const status = trpc.site.status.useQuery(undefined, { retry: 0, staleTime: 60_000 });
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [useToken, setUseToken] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const onSuccess = (message: string) => {
    toast.success(message);
    void utils.site.history.invalidate();
    void utils.business.admin.overview.invalidate();
  };

  /** Turns a failed connect into one plain sentence that names the cause. */
  const failureText = (message: string): string => {
    const site = status.data;
    if (site && !site.reachable) {
      return `${site.siteUrl} does not answer. ${site.detail ?? ""} The history cannot be read until the site is up.`.trim();
    }
    if (site && !site.adminPassword && /password|session|401|403/i.test(message)) {
      return `${site.siteUrl} answers, but it has no admin password set. Set the password at ${site.siteUrl}/agentplus.admin, then connect again.`;
    }
    return message;
  };

  const connect = trpc.site.connect.useMutation({
    onSuccess: result => {
      setPassword("");
      setToken("");
      setFailure(null);
      onSuccess(
        `Connected. ${result.imported} record${result.imported === 1 ? "" : "s"} copied from agentsplus.online.` +
          (result.warning ? ` Some lists did not answer: ${result.warning}` : "")
      );
    },
    onError: error => {
      const text = failureText(error.message);
      setFailure(text);
      toast.error(text);
      void utils.site.status.invalidate();
    },
  });
  const sync = trpc.site.sync.useMutation({
    onSuccess: result => {
      setFailure(null);
      onSuccess(`${result.imported} record${result.imported === 1 ? "" : "s"} copied from agentsplus.online.`);
    },
    onError: error => {
      setFailure(failureText(error.message));
      toast.error(failureText(error.message));
    },
  });
  const disconnect = trpc.site.disconnect.useMutation({
    onSuccess: () => onSuccess("The public site history was removed from this workspace."),
    onError: error => toast.error(error.message),
  });

  if (history.isLoading) return <Loading label="Reading the public site admin history" />;
  if (history.error || !history.data) {
    return (
      <Empty
        icon={<ShieldCheck size={18} />}
        title="Public site history unavailable"
        description={history.error?.message ?? "Try again in a moment."}
      />
    );
  }

  const data = history.data;
  const rows = data.rows.slice(0, limit);
  const site = status.data;

  const check = (
    <div className="bx-bridge-counts" style={{ marginBottom: 10 }}>
      {status.isLoading ? (
        <span className="bx-muted">Checking {data.siteUrl}…</span>
      ) : site ? (
        <>
          <span className="bx-bridge-count" style={{ color: site.reachable ? "#15803d" : "#b91c1c" }}>
            {site.reachable ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />} Site answers:{" "}
            <b>{site.reachable ? "yes" : "no"}</b>
          </span>
          <span className="bx-bridge-count" style={{ color: site.adminPassword ? "#15803d" : "#b45309" }}>
            {site.adminPassword ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />} Admin password set:{" "}
            <b>{site.adminPassword ? "yes" : site.reachable ? "no" : "unknown"}</b>
          </span>
          <Button size="sm" variant="ghost" icon={<RefreshCw size={12} />} loading={status.isFetching} onClick={() => void status.refetch()}>
            Check again
          </Button>
        </>
      ) : (
        <span
          className="bx-bridge-count"
          style={{ color: "#b91c1c" }}
          title={status.error?.message ?? undefined}
        >
          <AlertTriangle size={12} /> Site check failed
        </span>
      )}
    </div>
  );

  return (
    <Card
      title={title ?? "Site admin history (agentsplus.online)"}
      subtitle={
        data.connected
          ? `${data.rows.length} records copied from the public site · last sync ${relativeTime(data.lastSyncAt) || "not yet"}`
          : "Sign in once with the password you use at agentsplus.online/agentplus.admin"
      }
      actions={
        data.connected ? (
          <>
            <Button size="sm" icon={<RefreshCw size={13} />} loading={sync.isPending} onClick={() => sync.mutate()}>
              Sync now
            </Button>
            <Button
              size="sm"
              variant="ghost"
              loading={disconnect.isPending}
              onClick={() => {
                if (window.confirm("Remove the public site history from this workspace and forget the saved session?")) disconnect.mutate();
              }}
            >
              Disconnect
            </Button>
          </>
        ) : undefined
      }
    >
      {check}
      {failure && (
        <p className="bx-hint" style={{ color: "#b91c1c", marginBottom: 8 }}>
          Connect failed: {failure}
        </p>
      )}
      {data.connected ? (
        <>
          <div className="bx-bridge-counts" style={{ marginBottom: 10 }}>
            {Object.entries(data.counts).map(([kind, count]) => (
              <span key={kind} className="bx-bridge-count">
                <Globe2 size={12} /> {kindLabels[kind] ?? kind} <b>{count}</b>
              </span>
            ))}
            {data.countries.length > 0 &&
              data.countries.slice(0, 6).map(row => (
                <span key={row.country} className="bx-bridge-count">
                  {countryLabel(row.country)} <b>{row.count}</b>
                </span>
              ))}
            {data.rows.length === 0 && <span className="bx-muted">No records yet. Press Sync now.</span>}
          </div>
          {data.lastError && (
            <p className="bx-hint" style={{ color: "var(--bx-amber, #b45309)", marginBottom: 8 }}>
              Last error: {data.lastError}
            </p>
          )}
          {rows.length > 0 ? (
            <div className="bx-table-wrap">
              <table className="bx-table">
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Record</th>
                    <th>Country</th>
                    <th>Status</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={`${row.kind}-${row.id}`}>
                      <td>{kindLabels[row.kind] ?? row.kind}</td>
                      <td>
                        <div className="bx-row-title">
                          <b>{row.title}</b>
                          <small>{row.detail || "—"}</small>
                        </div>
                      </td>
                      <td>{row.country ? countryLabel(row.country) : <span className="bx-muted">Unknown</span>}</td>
                      <td>{row.status || "—"}</td>
                      <td>{relativeTime(row.occurredAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="bx-muted" style={{ fontSize: 12 }}>
              The site session is saved, but the site returned no admin records. Press Sync now to try again.
            </p>
          )}
          <p className="bx-hint" style={{ marginTop: 10 }}>
            Copied from the public site's admin area.{" "}
            <a className="bx-link" href={`${data.siteUrl}/agentplus.admin`} target="_blank" rel="noreferrer">
              Open the site admin
            </a>
            .
          </p>
        </>
      ) : (
        <form
          onSubmit={event => {
            event.preventDefault();
            if (useToken ? token.trim() : password.trim()) {
              connect.mutate(useToken ? { token: token.trim() } : { password });
            }
          }}
        >
          {useToken ? (
            <Field
              label="Site session token"
              hint="Open agentsplus.online/agentplus.admin, sign in, then copy the ap_admin_token value from your browser storage. Use this only if the password form fails."
            >
              <Input value={token} maxLength={4000} onChange={event => setToken(event.target.value)} placeholder="Session token" />
            </Field>
          ) : (
            <Field
              label="Public site admin password"
              hint="The password you use at agentsplus.online/agentplus.admin. It is used once to get a session, and only that session is stored, encrypted."
            >
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                maxLength={200}
                onChange={event => setPassword(event.target.value)}
                placeholder="Site admin password"
              />
            </Field>
          )}
          <div style={{ marginTop: 10, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <Button
              variant="primary"
              type="submit"
              icon={<KeyRound size={13} />}
              loading={connect.isPending}
              disabled={useToken ? !token.trim() : !password.trim()}
            >
              Connect public site
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setUseToken(value => !value)}>
              {useToken ? "Use the password instead" : "Paste a session instead"}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
