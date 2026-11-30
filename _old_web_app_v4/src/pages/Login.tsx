import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpenCheck, Network, ShieldCheck } from "lucide-react";
import { api, setCsrf } from "../api";
import { useAuth } from "../auth";
import { ErrorBox, Field, PasswordInput } from "../ui";

type Mode = "login" | "register" | "recover" | "reset";
interface AuthConfig { registration_open: boolean; has_users: boolean; https: boolean; guest_chat: boolean }

export default function LoginPage() {
  const { refresh } = useAuth();
  const cfg = useQuery({ queryKey: ["auth-config"], queryFn: () => api<AuthConfig>("/api/auth/config") });
  const [mode, setMode] = useState<Mode>("login");
  const [form, setForm] = useState<Record<string, string>>({});
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const firstRun = cfg.data && !cfg.data.has_users;
  const effective: Mode = firstRun ? "register" : mode;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try {
      if (effective === "login") {
        const r = await api<{ csrf_token: string }>("/api/auth/login", { body: { username: form.username ?? "", password: form.password ?? "", remember } });
        setCsrf(r.csrf_token); await refresh();
      } else if (effective === "register") {
        const r = await api<{ csrf_token: string }>("/api/auth/register", { body: {
          first_name: form.first_name ?? "", last_name: form.last_name ?? "", username: form.username ?? "",
          email: form.email ?? "", phone: "", password: form.password ?? "", confirm_password: form.confirm ?? "" } });
        setCsrf(r.csrf_token); await refresh();
      } else if (effective === "recover") {
        const r = await api<{ message: string }>("/api/auth/recovery/request", { body: { lookup: form.lookup ?? "", message: form.message ?? "" } });
        setNotice(r.message);
      } else {
        await api("/api/auth/recovery/reset", { body: { token: form.token ?? "", password: form.password ?? "", confirm_password: form.confirm ?? "" } });
        setNotice("Password updated. Sign in with your new password."); setMode("login");
      }
    } catch (err) { setError(err); } finally { setBusy(false); }
  }

  const titles: Record<Mode, [string, string]> = {
    login: ["Welcome back", "Sign in to continue your research."],
    register: [firstRun ? "Set up Rama" : "Create an account", firstRun ? "The first account becomes the administrator." : "Join your team's workspace."],
    recover: ["Recover access", "An administrator reviews recovery requests and sends you a one-time reset token."],
    reset: ["Set a new password", "Paste the reset token you received from your administrator."],
  };
  const [title, sub] = titles[effective];

  return (
    <div className="auth-wrap">
      <section className="auth-art" aria-hidden="true">
        <div className="brand"><img src="/favicon.svg" width={32} height={32} alt="" /><div className="brand-name">Rama</div></div>
        <p className="auth-quote">Answers you can <em>trace back</em> to the page they came from.</p>
        <div className="auth-points">
          <div><BookOpenCheck size={18} /><span>Upload PDFs, Word files and notes. Every answer cites the exact passages it used.</span></div>
          <div><Network size={18} /><span>One server for the whole team, on Mac, Windows, Linux, phones and tablets.</span></div>
          <div><ShieldCheck size={18} /><span>Private collections per person, scoped API keys, and admin-verified corrections.</span></div>
        </div>
      </section>
      <section className="auth-panel">
        <form className="auth-card stack" onSubmit={submit} style={{ gap: "var(--space-4)" }}>
          <div>
            <div className="auth-brand"><img src="/favicon.svg" width={28} height={28} alt="" />Rama</div>
            <h1 className="page-title">{title}</h1>
            <p className="page-sub">{sub}</p>
          </div>
          {cfg.data && !cfg.data.https && location.hostname !== "localhost" && location.hostname !== "127.0.0.1" && (
            <div className="alert info">This connection is not using HTTPS. Ask your administrator to enable TLS before using real passwords.</div>
          )}
          <ErrorBox error={error} />
          {notice && <div className="alert success">{notice}</div>}
          {effective === "register" && (
            <div className="grid grid-2">
              <Field label="First name"><input className="input" required autoComplete="given-name" onChange={set("first_name")} /></Field>
              <Field label="Last name"><input className="input" required autoComplete="family-name" onChange={set("last_name")} /></Field>
            </div>
          )}
          {(effective === "login" || effective === "register") && (
            <Field label={effective === "login" ? "Username or email" : "Username"}>
              <input className="input" required autoComplete="username" autoCapitalize="none" onChange={set("username")} />
            </Field>
          )}
          {effective === "register" && <Field label="Email"><input className="input" type="email" required autoComplete="email" onChange={set("email")} /></Field>}
          {effective === "recover" && <>
            <Field label="Username or email"><input className="input" required onChange={set("lookup")} /></Field>
            <Field label="Note for the administrator" hint="Optional. Help them confirm it is you."><textarea className="textarea" onChange={set("message")} /></Field>
          </>}
          {effective === "reset" && <Field label="Reset token"><input className="input mono" required onChange={set("token")} /></Field>}
          {effective !== "recover" && (
            <Field label={effective === "reset" ? "New password" : "Password"} hint={effective !== "login" ? "At least 12 characters." : undefined}>
              <PasswordInput className="input" required autoComplete={effective === "login" ? "current-password" : "new-password"} onChange={set("password")} />
            </Field>
          )}
          {(effective === "register" || effective === "reset") && (
            <Field label="Confirm password"><PasswordInput className="input" required autoComplete="new-password" onChange={set("confirm")} /></Field>
          )}
          {effective === "login" && (
            <label className="check"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Keep me signed in on this device</label>
          )}
          <button className="btn primary" type="submit" disabled={busy} style={{ minHeight: 42 }}>
            {busy ? "Please wait…" : { login: "Sign in", register: firstRun ? "Create administrator" : "Create account", recover: "Send request", reset: "Update password" }[effective]}
          </button>
          {!firstRun && (
            <div className="row between small">
              {effective === "login" ? <>
                {cfg.data?.registration_open ? <button type="button" className="btn ghost sm" onClick={() => setMode("register")}>Create an account</button> : <span className="faint xs">Registration is by invitation</span>}
                <button type="button" className="btn ghost sm" onClick={() => setMode("recover")}>Forgot password?</button>
              </> : <>
                <button type="button" className="btn ghost sm" onClick={() => setMode("login")}>Back to sign in</button>
                {effective === "recover" && <button type="button" className="btn ghost sm" onClick={() => setMode("reset")}>I have a reset token</button>}
              </>}
            </div>
          )}
        </form>
      </section>
    </div>
  );
}
