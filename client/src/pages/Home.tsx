import { useState } from "react";
import { ArrowUpRight, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Redirect } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { devLogin, startLogin } from "@/const";

export default function Home() {
  const auth = useAuth();
  const [devSigningIn, setDevSigningIn] = useState(false);
  const devAuth = Boolean(window.__MANUS_CONFIG__?.devAuth);

  const handleDevLogin = async () => {
    setDevSigningIn(true);
    try {
      await devLogin();
      window.location.reload();
    } catch (error) {
      setDevSigningIn(false);
      toast.error(error instanceof Error ? error.message : "Local sign-in failed");
    }
  };

  if (auth.loading) {
    return (
      <div className="loading-screen">
        <div className="brand-mark"><span>A</span><i>+</i></div>
        <Loader2 className="spin" size={17} /> Loading AgentPlus
      </div>
    );
  }

  if (auth.user) return <Redirect to="/dashboard" />;

  return (
    <main className="signin-shell">
      <div className="signin-card">
        <div className="brand-lockup">
          <div className="brand-mark"><span>A</span><i>+</i></div>
          <div><b>agentplus</b><small>BUSINESS OS</small></div>
        </div>
        <div className="signin-rule" />
        <span className="eyebrow">INTERNAL OPERATIONS</span>
        <h1>Run the business.<br /><em>From one place.</em></h1>
        <p>Clients, projects, payments, invoices and reports — the operating system for AgentPlus.</p>
        <button className="signin-button" onClick={() => startLogin()}>Sign in with Manus <ArrowUpRight size={16} /></button>
        {devAuth && (
          <>
            <button className="signin-button dev" disabled={devSigningIn} onClick={() => void handleDevLogin()}>
              {devSigningIn ? <><Loader2 className="spin" size={14} /> Signing in…</> : "Continue in local dev mode"}
            </button>
            <p className="signin-dev-note">Local development · no Manus account required</p>
          </>
        )}
        <div className="signin-foot"><ShieldCheck size={13} /> Secure sign-in via Manus <span>·</span> Shared AgentPlus workspace</div>
      </div>
      <div className="signin-side">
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
