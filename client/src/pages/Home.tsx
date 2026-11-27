import { useState, type FormEvent } from "react";
import { ArrowUpRight, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Redirect } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { devLogin } from "@/const";

type Mode = "signin" | "signup";

export default function Home() {
  const auth = useAuth();
  const [devSigningIn, setDevSigningIn] = useState(false);
  const [mode, setMode] = useState<Mode>("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Set only on a local server started with LOCAL_DEV_AUTH=1.
  const devAuth = Boolean(window.__APP_CONFIG__?.devAuth);

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setError("");
    setPassword("");
    setConfirmPassword("");
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;

    if (mode === "signup" && !name.trim()) {
      setError("Enter your full name");
      return;
    }
    if (mode === "signup" && password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const response = await fetch(mode === "signup" ? "/api/auth/signup" : "/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "signup"
            ? { name: name.trim(), email: email.trim(), password }
            : { email: email.trim(), password }
        ),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Something went wrong");
      window.location.reload();
    } catch (submitError) {
      setBusy(false);
      setError(submitError instanceof Error ? submitError.message : "Something went wrong");
    }
  };

  const handleDevLogin = async () => {
    setDevSigningIn(true);
    try {
      await devLogin();
      window.location.reload();
    } catch (devError) {
      setDevSigningIn(false);
      toast.error(devError instanceof Error ? devError.message : "Local sign-in failed");
    }
  };

  if (auth.loading) {
    return (
      <div className="loading-screen">
        <img className="brand-mark brand-logo-image" src="/agentplus-logo.jpeg" alt="AgentPlus" />
        <Loader2 className="spin" size={17} /> Loading AgentPlus
      </div>
    );
  }

  if (auth.user) return <Redirect to="/dashboard" />;

  const signingUp = mode === "signup";

  return (
    <main className="signin-shell">
      <div className="signin-card">
        <div className="brand-lockup">
          <img className="brand-mark brand-logo-image" src="/agentplus-logo.jpeg" alt="AgentPlus" />
          <div><b>agentplus</b><small>BUSINESS OS</small></div>
        </div>
        <div className="signin-rule" />
        <span className="eyebrow">INTERNAL OPERATIONS</span>
        <h1>Run the business.<br /><em>From one place.</em></h1>
        <p>Clients, projects, payments, invoices and reports — the operating system for AgentPlus.</p>
        <div className="signin-tabs" role="tablist" aria-label="Account access">
          <button
            type="button"
            role="tab"
            aria-selected={!signingUp}
            data-active={!signingUp}
            className="signin-tab"
            onClick={() => switchMode("signin")}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={signingUp}
            data-active={signingUp}
            className="signin-tab"
            onClick={() => switchMode("signup")}
          >
            Create account
          </button>
        </div>
        <form className="signin-form" onSubmit={handleSubmit}>
          {signingUp && (
            <label className="signin-field">
              <span>Full name</span>
              <input
                type="text"
                autoComplete="name"
                value={name}
                onChange={event => setName(event.target.value)}
                required
              />
            </label>
          )}
          <label className="signin-field">
            <span>Email</span>
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={event => setEmail(event.target.value)}
              required
              autoFocus={!signingUp}
            />
          </label>
          <label className="signin-field">
            <span>Password</span>
            <input
              type="password"
              autoComplete={signingUp ? "new-password" : "current-password"}
              minLength={signingUp ? 8 : undefined}
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
            />
          </label>
          {signingUp && (
            <label className="signin-field">
              <span>Confirm password</span>
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={confirmPassword}
                onChange={event => setConfirmPassword(event.target.value)}
                required
              />
            </label>
          )}
          {error && <p className="signin-error" role="alert">{error}</p>}
          <button className="signin-button" type="submit" disabled={busy}>
            {busy ? (
              <><Loader2 className="spin" size={14} /> {signingUp ? "Creating account…" : "Signing in…"}</>
            ) : signingUp ? (
              <>Create account <ArrowUpRight size={16} /></>
            ) : (
              <>Sign in <ArrowUpRight size={16} /></>
            )}
          </button>
        </form>
        <p className="signin-hint">
          {signingUp
            ? "The first account created is the workspace administrator. Everyone who signs up after that joins as staff, and the administrator can change roles in Team."
            : "Use the email and password on your AgentPlus account."}
        </p>
        {devAuth && (
          <>
            <button className="signin-button dev" disabled={devSigningIn} onClick={() => void handleDevLogin()}>
              {devSigningIn ? <><Loader2 className="spin" size={14} /> Signing in…</> : "Continue in local dev mode"}
            </button>
            <p className="signin-dev-note">Local development only · never enabled in production</p>
          </>
        )}
        <div className="signin-foot"><ShieldCheck size={13} /> Email and password accounts <span>·</span> Shared AgentPlus workspace</div>
      </div>
      <div className="signin-side">
        <div className="signin-brand-art"><img src="/agentplus-logo.jpeg" alt="AgentPlus — AI agents, automation, growth" /></div>
        <div className="side-grid">
          <div className="side-grid-head">INSIDE AGENTPLUS <span>AGENTPLUS / 01</span></div>
          {["Executive dashboard with live financials", "CRM, projects, invoices and service pricing", "Reports, audit trails and role-based access"].map((feature, index) => (
            <div className="side-task" key={feature}>
              <i>{String(index + 1).padStart(2, "0")}</i>
              <span>{feature}</span>
              <small>{["INSIGHT", "OPERATIONS", "CONTROL"][index]}</small>
            </div>
          ))}
        </div>
        <p className="side-caption">One operating picture for revenue, delivery and the team.</p>
      </div>
    </main>
  );
}
