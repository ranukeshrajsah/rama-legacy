import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, Laptop, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { useAuth } from "../auth";
import { Dialog, ErrorBox, Field, PasswordInput, SkeletonRows, fmtDate, useToast } from "../ui";
import { DEV_STATS_KEY, devStatsOn, writeJson } from "../lib/local";
import { UsageStats } from "../components/settings/UsageSection";

interface NotificationPrefs { job?: boolean; canvas_comment?: boolean; digest?: boolean }
interface Prefs { theme: string; language: string; timezone: string; streaming_enabled: boolean; memory_enabled: boolean; notification_prefs?: NotificationPrefs }
interface Session { session_id: string; created_at: string; expires_at: string; current: boolean }
interface ApiKey { key_id: string; prefix: string; name: string; scopes: string[]; created_at: number; last_used_at: number | null; expires_at: number | null; revoked: boolean }
interface Memory { memory_id: string; content: string; created_at: string }

function Section({ id, title, desc, children }: { id: string; title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="settings-section" id={id} style={{ scrollMarginTop: "var(--space-4)" }}>
      <div><h2 className="card-title" style={{ margin: 0 }}>{title}</h2>{desc && <p className="small muted" style={{ margin: "var(--space-1) 0 0" }}>{desc}</p>}</div>
      <div className="card stack">{children}</div>
    </section>
  );
}

function Profile() {
  const toast = useToast();
  const { refresh } = useAuth();
  const q = useQuery({ queryKey: ["profile"], queryFn: () => api<{ user: Record<string, string>; profile: Record<string, string> }>("/api/account/profile") });
  const [f, setF] = useState<Record<string, string>>({});
  useEffect(() => {
    if (q.data) setF({ first_name: q.data.profile.first_name ?? q.data.user.first_name ?? "", last_name: q.data.profile.last_name ?? q.data.user.last_name ?? "", username: q.data.user.username ?? "", email: q.data.user.email ?? "", phone: q.data.user.phone ?? "" });
  }, [q.data]);
  const save = useMutation({ mutationFn: () => api("/api/account/profile", { method: "PATCH", body: f }), onSuccess: () => { toast("Profile saved"); refresh(); } });
  if (q.isLoading) return <SkeletonRows n={3} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <ErrorBox error={save.error} />
      <div className="grid grid-2">
        <Field label="First name"><input className="input" value={f.first_name ?? ""} onChange={set("first_name")} /></Field>
        <Field label="Last name"><input className="input" value={f.last_name ?? ""} onChange={set("last_name")} /></Field>
        <Field label="Username"><input className="input" value={f.username ?? ""} onChange={set("username")} /></Field>
        <Field label="Email"><input className="input" type="email" value={f.email ?? ""} onChange={set("email")} /></Field>
        <Field label="Phone" hint="Optional"><input className="input" type="tel" value={f.phone ?? ""} onChange={set("phone")} /></Field>
      </div>
      <div><button className="btn primary" disabled={save.isPending}>Save profile</button></div>
    </form>
  );
}

function Preferences() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["prefs"], queryFn: () => api<Prefs>("/api/account/preferences") });
  const save = useMutation({
    mutationFn: (v: Partial<Prefs>) => api<Prefs>("/api/account/preferences", { method: "PATCH", body: v }),
    onSuccess: (d) => { qc.setQueryData(["prefs"], d); qc.invalidateQueries({ queryKey: ["memory"] }); },
  });
  if (q.isLoading) return <SkeletonRows n={3} />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <SkeletonRows n={3} />;
  const p = q.data;
  return (
    <>
      <ErrorBox error={save.error} />
      <div className="grid grid-3">
        <Field label="Theme"><select className="select" value={p.theme === "system" ? "auto" : p.theme} onChange={(e) => save.mutate({ theme: e.target.value })}><option value="auto">Match system</option><option value="light">Light</option><option value="dark">Dark</option></select></Field>
        <Field label="Language"><select className="select" value={p.language} onChange={(e) => save.mutate({ language: e.target.value })}>
          {[["en", "English"], ["ne", "नेपाली"], ["hi", "हिन्दी"], ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"], ["zh", "中文"], ["ar", "العربية"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select></Field>
        <Field label="Time zone"><select className="select" value={p.timezone} onChange={(e) => save.mutate({ timezone: e.target.value })}>
          {Array.from(new Set([p.timezone, Intl.DateTimeFormat().resolvedOptions().timeZone, "UTC", ...((Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [])])).map((z) => <option key={z} value={z}>{z}</option>)}
        </select></Field>
      </div>
      <label className="check"><input type="checkbox" checked={p.streaming_enabled} onChange={(e) => save.mutate({ streaming_enabled: e.target.checked })} />Stream answers as they're written</label>
      <label className="check"><input type="checkbox" checked={p.memory_enabled} onChange={(e) => save.mutate({ memory_enabled: e.target.checked })} />Personal memory — let Rama remember facts you save below</label>
      <div className="stack" style={{ gap: "var(--space-2)", borderTop: "1px solid var(--border)", paddingTop: "var(--space-3)" }}>
        <div className="small"><b>Notifications</b> <span className="muted">— shown in the bell; everything is on unless you turn it off.</span></div>
        {([["job", "Job updates", "When a background job finishes or fails"],
           ["canvas_comment", "Canvas comments", "When someone comments on your canvas"],
           ["digest", "Digests", "Periodic summary emails and in-app digests"]] as [keyof NotificationPrefs, string, string][]).map(([key, label, hint]) => (
          <label key={key} className="check" title={hint}>
            <input type="checkbox" checked={p.notification_prefs?.[key] !== false}
              onChange={(e) => save.mutate({ notification_prefs: { [key]: e.target.checked } as NotificationPrefs })} />
            <span>{label} <span className="xs muted">{hint}</span></span>
          </label>
        ))}
      </div>
    </>
  );
}

function MemoryList() {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const q = useQuery({ queryKey: ["memory"], queryFn: () => api<{ enabled: boolean; entries: Memory[] }>("/api/account/memory") });
  const inv = () => qc.invalidateQueries({ queryKey: ["memory"] });
  const add = useMutation({ mutationFn: () => api("/api/account/memory", { body: { content: text } }), onSuccess: () => { setText(""); inv(); } });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/account/memory/${id}`, { method: "DELETE" }), onSuccess: inv });
  if (q.isLoading) return <SkeletonRows n={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <SkeletonRows n={2} />;
  if (!q.data.enabled) return <p className="small muted" style={{ margin: 0 }}>Turn on personal memory in Preferences to save facts about yourself or your work.</p>;
  return (
    <>
      <ErrorBox error={add.error} />
      <form className="row" style={{ flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); if (text.trim()) add.mutate(); }}>
        <input className="input" placeholder="e.g. I work on the Kathmandu water project" value={text} onChange={(e) => setText(e.target.value)} aria-label="New memory" />
        <button className="btn" disabled={!text.trim()}><Plus size={15} />Add</button>
      </form>
      {q.data.entries.map((m) => (
        <div key={m.memory_id} className="row between small" style={{ borderTop: "1px solid var(--border)", paddingTop: "var(--space-2)", flexWrap: "nowrap" }}>
          <span>{m.content}</span>
          <button className="btn ghost icon sm" aria-label="Delete memory" onClick={() => del.mutate(m.memory_id)}><Trash2 size={13} /></button>
        </div>
      ))}
    </>
  );
}

function Password() {
  const { refresh } = useAuth();
  const [f, setF] = useState({ current_password: "", password: "", confirm_password: "" });
  const m = useMutation({ mutationFn: () => api("/api/account/password", { body: f }), onSuccess: () => refresh() });
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <ErrorBox error={m.error} />
      <div className="grid grid-3">
        <Field label="Current password"><PasswordInput className="input" autoComplete="current-password" required value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} /></Field>
        <Field label="New password"><PasswordInput className="input" autoComplete="new-password" required minLength={12} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label="Confirm"><PasswordInput className="input" autoComplete="new-password" required value={f.confirm_password} onChange={(e) => setF({ ...f, confirm_password: e.target.value })} /></Field>
      </div>
      <p className="xs muted" style={{ margin: 0 }}>Changing your password signs you out everywhere and revokes your API keys.</p>
      <div><button className="btn primary" disabled={m.isPending}>Change password</button></div>
    </form>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => api<Session[]>("/api/account/sessions") });
  const del = useMutation({ mutationFn: (id: string) => api(`/api/account/sessions/${id}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }) });
  if (q.isLoading) return <SkeletonRows n={2} />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <SkeletonRows n={2} />;
  if (!q.data.length) return <p className="small muted" style={{ margin: 0 }}>No active sessions.</p>;
  return <>{q.data.map((s) => (
    <div key={s.session_id} className="row between small" style={{ flexWrap: "nowrap" }}>
      <div className="row" style={{ gap: "var(--space-2)" }}><Laptop size={15} className="faint" /><span>Signed in {fmtDate(s.created_at)}</span>{s.current && <span className="badge accent">This device</span>}</div>
      {!s.current && <button className="btn ghost sm" onClick={() => del.mutate(s.session_id)}>Sign out</button>}
    </div>
  ))}</>;
}

function ApiKeys() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["chat"]);
  const [days, setDays] = useState("90");
  const [created, setCreated] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["api-keys"], queryFn: () => api<ApiKey[]>("/api/account/api-keys") });
  const inv = () => qc.invalidateQueries({ queryKey: ["api-keys"] });
  const make = useMutation({
    mutationFn: () => api<{ key: string }>("/api/account/api-keys", { body: { name, scopes, expires_days: days ? Number(days) : null } }),
    onSuccess: (r) => { setCreated(r.key); setCreating(false); setName(""); inv(); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/api/account/api-keys/${id}`, { method: "DELETE" }), onSuccess: inv });
  const all = ["chat", "knowledge:read", "knowledge:write", ...(user?.is_admin ? ["admin"] : [])];
  const active = (q.data ?? []).filter((k) => !k.revoked);
  return (
    <>
      {q.isLoading ? <SkeletonRows n={2} /> : q.error ? <ErrorBox error={q.error} /> : null}
      <p className="small muted" style={{ margin: 0 }}>
        Use keys with any OpenAI-compatible client: base URL <code className="mono">{location.origin}/v1</code>, model <code className="mono">rama</code>.
      </p>
      {active.map((k) => (
        <div key={k.key_id} className="row between small" style={{ borderTop: "1px solid var(--border)", paddingTop: "var(--space-2)", flexWrap: "nowrap" }}>
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: "var(--space-2)" }}><b>{k.name}</b><code className="mono xs faint">{k.prefix}…</code></div>
            <div className="xs muted">{k.scopes.join(", ")} · {k.last_used_at ? `used ${fmtDate(k.last_used_at)}` : "never used"}{k.expires_at ? ` · expires ${fmtDate(k.expires_at)}` : ""}</div>
          </div>
          <button className="btn ghost sm danger" onClick={() => revoke.mutate(k.key_id)}>Revoke</button>
        </div>
      ))}
      <div><button className="btn" onClick={() => setCreating(true)}><KeyRound size={15} />New API key</button></div>
      {creating && (
        <Dialog title="New API key" onClose={() => setCreating(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); make.mutate(); }}>
            <ErrorBox error={make.error} />
            <Field label="Name"><input className="input" required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Laptop script" /></Field>
            <Field label="Permissions">{all.map((s) => (
              <label key={s} className="check"><input type="checkbox" checked={scopes.includes(s)} onChange={(e) => setScopes((x) => e.target.checked ? [...x, s] : x.filter((y) => y !== s))} /><span className="mono small">{s}</span></label>
            ))}</Field>
            <Field label="Expires"><select className="select" value={days} onChange={(e) => setDays(e.target.value)}><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option><option value="">Never</option></select></Field>
            <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={() => setCreating(false)}>Cancel</button><button className="btn primary" disabled={!name.trim() || !scopes.length || make.isPending}>Create key</button></div>
          </form>
        </Dialog>
      )}
      {created && (
        <Dialog title="Copy your API key" onClose={() => setCreated(null)}>
          <div className="stack">
            <p className="small" style={{ margin: 0 }}>This is the only time the key is shown. It is stored as a hash.</p>
            <div className="secret">{created}</div>
            <button className="btn primary" onClick={() => navigator.clipboard?.writeText(created)}>Copy key</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function DangerZone() {
  const { user, refresh } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const del = useMutation({ mutationFn: () => api("/api/account/delete", { body: { password, confirmation } }), onSuccess: () => refresh() });
  async function exportData() {
    const data = await api("/api/account/export");
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `rama-export-${user?.username}.json` });
    a.click(); URL.revokeObjectURL(url);
  }
  return (
    <>
      <div className="row between"><span className="small">Download your profile, conversations, memory and key list as JSON.</span><button className="btn" onClick={exportData}><Download size={15} />Export data</button></div>
      <div className="row between" style={{ borderTop: "1px solid var(--border)", paddingTop: "var(--space-3)" }}><span className="small">Permanently delete your account and personal collections.</span><button className="btn danger" onClick={() => setOpen(true)}>Delete account</button></div>
      {open && (
        <Dialog title="Delete account" onClose={() => setOpen(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); del.mutate(); }}>
            <div className="alert error">This cannot be undone.</div>
            <ErrorBox error={del.error} />
            <Field label="Password"><PasswordInput className="input" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Field label={`Type your username (${user?.username}) to confirm`}><input className="input" required value={confirmation} onChange={(e) => setConfirmation(e.target.value)} /></Field>
            <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancel</button><button className="btn danger" disabled={confirmation !== user?.username || del.isPending}>Delete forever</button></div>
          </form>
        </Dialog>
      )}
    </>
  );
}

function DisplayPrefs() {
  const [on, setOn] = useState(devStatsOn());
  return (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => { setOn(e.target.checked); writeJson(DEV_STATS_KEY, e.target.checked); }} />
      Show developer statistics under answers (tokens, timings, memory). This browser only.
    </label>
  );
}

export default function SettingsPage() {
  const items: [string, string][] = [["profile", "Profile"], ["preferences", "Preferences"], ["display", "Display"], ["personal-memory", "Personal memory"], ["usage", "Usage"], ["api-keys", "API keys"], ["devices", "Devices"], ["password", "Password"], ["data-and-deletion", "Data and deletion"]];
  return (
    <div className="page" style={{ maxWidth: 1040 }}>
      <div className="page-head"><div><h1 className="page-title">Settings</h1><p className="page-sub">Your account, preferences, devices and API access.</p></div></div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">{items.map(([id, l]) => <a key={id} href={`#${id}`}>{l}</a>)}</nav>
        <div className="stack" style={{ gap: "var(--space-8)", minWidth: 0 }}>
          <Section id="profile" title="Profile"><Profile /></Section>
          <Section id="preferences" title="Preferences"><Preferences /></Section>
          <Section id="display" title="Display" desc="Choices that only affect this browser."><DisplayPrefs /></Section>
          <Section id="personal-memory" title="Personal memory" desc="Facts included as context in your own conversations."><MemoryList /></Section>
          <Section id="usage" title="Usage & activity" desc="Your token and request totals over a rolling window."><UsageStats /></Section>
          <Section id="api-keys" title="API keys" desc="Scoped keys for scripts, apps and the OpenAI SDK."><ApiKeys /></Section>
          <Section id="devices" title="Devices" desc="Where you're signed in."><Sessions /></Section>
          <Section id="password" title="Password"><Password /></Section>
          <Section id="data-and-deletion" title="Data and deletion"><DangerZone /></Section>
        </div>
      </div>
    </div>
  );
}
