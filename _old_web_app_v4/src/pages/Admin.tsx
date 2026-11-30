import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, KeyRound, Lock, ShieldCheck, X } from "lucide-react";
import { api, hasAdminKey, setAdminKey, ApiError } from "../api";
import { sydneyApi } from "../lib/sydneyApi";
import { Dialog, Empty, ErrorBox, Field, PasswordInput, SkeletonRows, fmtDate, useToast } from "../ui";

interface AdminUser { user_id: string; username: string; email: string; is_admin: boolean; account_status: string; verification_required: boolean; created_at: string; first_name?: string; last_name?: string }
type FB = Record<string, string>;
interface Recovery { request_id: string; timestamp: string; lookup_value: string; username: string; email: string; request_message: string; request_status: string; contact_verified: boolean }
interface Audit { audit_id: string; timestamp: string; admin_user_id: string; action: string; request_id?: string; subject_user_id?: string }

function Unlock({ onUnlocked }: { onUnlocked: () => void }) {
  const status = useQuery({ queryKey: ["admin-keys"], queryFn: () => api<{ configured: boolean; can_bootstrap: boolean }>("/api/admin/keys/status") });
  const [access, setAccess] = useState("");
  const [master, setMaster] = useState("");
  const [password, setPassword] = useState("");
  const qc = useQueryClient();
  const unlock = useMutation({
    mutationFn: async () => {
      setAdminKey(access);
      try { await api("/api/admin/keys/verify", { method: "POST", admin: true }); }
      catch (e) { setAdminKey(null); throw e; }
    },
    onSuccess: onUnlocked,
  });
  const bootstrap = useMutation({
    mutationFn: () => api("/api/admin/keys", { body: { master_key: master, access_key: access, bootstrap_password: password } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-keys"] }); unlock.mutate(); },
  });
  if (status.isLoading) return <SkeletonRows />;
  if (status.error) return <ErrorBox error={status.error} />;
  const setup = !status.data?.configured;
  return (
    <div className="card stack" style={{ maxWidth: 520, margin: "var(--space-8) auto" }}>
      <h2 className="card-title">{setup ? <KeyRound size={16} /> : <Lock size={16} />}{setup ? "Set up administrator keys" : "Unlock administration"}</h2>
      <p className="small muted" style={{ margin: 0 }}>{setup
        ? "User management, feedback trust, recovery and audit require a second factor. Choose a master key (for rotating keys) and an access key (for daily unlocks). Each must be 16–256 characters. Store them in a password manager."
        : "Enter your administrator access key. It is kept in memory for this tab only and is never saved."}</p>
      {setup && !status.data?.can_bootstrap && <div className="alert error">Only the first administrator account can configure keys.</div>}
      <ErrorBox error={bootstrap.error ?? unlock.error} />
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (setup) bootstrap.mutate(); else unlock.mutate(); }}>
        {setup && <Field label="Master key"><PasswordInput className="input mono" minLength={16} maxLength={256} required value={master} onChange={(e) => setMaster(e.target.value)} autoComplete="off" /></Field>}
        <Field label="Access key"><PasswordInput className="input mono" minLength={16} maxLength={256} required value={access} onChange={(e) => setAccess(e.target.value)} autoComplete="off" autoFocus={!setup} /></Field>
        {setup && <Field label="Your account password"><PasswordInput className="input" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></Field>}
        <button className="btn primary" disabled={bootstrap.isPending || unlock.isPending || (setup && !status.data?.can_bootstrap)}>{setup ? "Save keys and unlock" : "Unlock"}</button>
      </form>
    </div>
  );
}

function Users() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-users"], queryFn: () => api<{ users: AdminUser[] }>("/api/admin/users", { admin: true }) });
  const set = useMutation({
    mutationFn: (v: { user_id: string; account_status: string }) => api("/api/admin/users/status", { body: v, admin: true }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-users"] }); toast("Account updated"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  if (q.isLoading) return <SkeletonRows />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>User</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th><th /></tr></thead>
        <tbody>{q.data!.users.map((u) => (
          <tr key={u.user_id}>
            <td><b>{u.username}</b><div className="xs muted">{[u.first_name, u.last_name].filter(Boolean).join(" ")}</div></td>
            <td className="small">{u.email}</td>
            <td>{u.is_admin ? <span className="badge accent">Admin</span> : <span className="badge">Member</span>}</td>
            <td>{u.account_status === "active" ? <span className="badge ok">Active</span> : <span className="badge danger">Disabled</span>}{u.verification_required && <span className="badge warn" style={{ marginLeft: 4 }}>Unverified</span>}</td>
            <td className="xs muted">{fmtDate(u.created_at)}</td>
            <td className="num">{!u.is_admin && (u.account_status === "active"
              ? <button className="btn ghost sm danger" onClick={() => confirm(`Disable ${u.username}? Their sessions and API keys are revoked.`) && set.mutate({ user_id: u.user_id, account_status: "disabled" })}>Disable</button>
              : <button className="btn sm" onClick={() => set.mutate({ user_id: u.user_id, account_status: "active" })}>Enable</button>)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Feedback() {
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState("unverified");
  const [open, setOpen] = useState<FB | null>(null);
  const q = useQuery({ queryKey: ["admin-feedback"], queryFn: () => api<{ feedback: FB[]; stats: Record<string, number | null> }>("/api/admin/feedback", { admin: true }) });
  const trust = useMutation({
    mutationFn: (v: { id: string; master_rating: number | null }) => api(`/api/admin/feedback/${v.id}/trust`, { body: { master_rating: v.master_rating }, admin: true }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-feedback"] }); setOpen(null); },
  });
  const REVIEW_TYPES = ["accuracy", "completeness", "clarity", "tone", "factuality", "safety", "style", "grounding", "other"];
  const [revType, setRevType] = useState("accuracy");
  const [origR, setOrigR] = useState<number | null>(null);
  const [corrR, setCorrR] = useState<number | null>(null);
  const review = useMutation({
    mutationFn: (v: { id: string; review_type: string; original_rating: number | null; corrected_rating: number | null }) =>
      api(`/api/admin/feedback/${v.id}/review`, { body: v, admin: true }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admin-feedback"] }); toast("Review saved", "info"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bRev, setBRev] = useState("accuracy");
  const [bOrig, setBOrig] = useState<number | null>(null);
  const [bCorr, setBCorr] = useState<number | null>(null);
  const batch = useMutation({
    mutationFn: (v: { feedback_ids: string[]; master_rating?: number | null; review_type?: string; original_rating?: number | null; corrected_rating?: number | null }) =>
      api("/api/admin/feedback/batch", { body: v, admin: true }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["admin-feedback"] });
      toast(`Updated ${r?.updated ?? 0} record(s)`, "info");
      setSel(new Set());
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const toggleSel = (id: string) => setSel((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  if (q.isLoading) return <SkeletonRows />;
  if (q.error) return <ErrorBox error={q.error} />;
  const s = q.data!.stats;
  const rows = [...q.data!.feedback].reverse().filter((r) =>
    filter === "all" ? true : filter === "trusted" ? r.master_rating === "1" : filter === "excluded" ? r.master_rating === "0" : !r.master_rating);
  const allSel = rows.length > 0 && rows.every((r) => sel.has(r.feedback_id));
  return (
    <div className="stack">
      <div className="row">
        {[["unverified", `Needs review (${s.unverified ?? 0})`], ["trusted", `Trusted (${s.trusted ?? 0})`], ["excluded", `Excluded (${s.excluded ?? 0})`], ["all", `All (${s.total ?? 0})`]].map(([k, l]) => (
          <button key={k} className={`btn sm${filter === k ? "" : " ghost"}`} onClick={() => setFilter(k)}>{l}</button>
        ))}
        {!!s.malformed_rows && <span className="badge warn" title="Rows in the legacy TSV that don't align to the 17 columns. They are preserved untouched.">{s.malformed_rows} malformed legacy rows preserved</span>}
      </div>
      <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <label className="row xs" style={{ gap: 6 }}>
          <input type="checkbox" checked={allSel} onChange={() => setSel(allSel ? new Set() : new Set(rows.map((r) => r.feedback_id)))} />
          Select all
        </label>
        <span className="xs muted">{sel.size} selected</span>
        <span style={{ flex: 1 }} />
        <button className="btn sm" disabled={!sel.size || batch.isPending} onClick={() => confirm(`Trust ${sel.size} record(s)?`) && batch.mutate({ feedback_ids: [...sel], master_rating: 1 })}>Trust selected</button>
        <button className="btn sm danger" disabled={!sel.size || batch.isPending} onClick={() => confirm(`Exclude ${sel.size} record(s)?`) && batch.mutate({ feedback_ids: [...sel], master_rating: 0 })}>Exclude selected</button>
        <button className="btn sm ghost" disabled={!sel.size || batch.isPending} onClick={() => confirm(`Clear trust on ${sel.size} record(s)?`) && batch.mutate({ feedback_ids: [...sel], master_rating: null })}>Clear selected</button>
        <select className="input" style={{ width: "auto" }} value={bRev} onChange={(e) => setBRev(e.target.value)}>
          {REVIEW_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select className="input" style={{ width: "auto" }} value={bOrig ?? ""} onChange={(e) => setBOrig(e.target.value === "" ? null : Number(e.target.value))}>
          <option value="">orig —</option>{[1,2,3,4,5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <select className="input" style={{ width: "auto" }} value={bCorr ?? ""} onChange={(e) => setBCorr(e.target.value === "" ? null : Number(e.target.value))}>
          <option value="">corr —</option>{[1,2,3,4,5].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
        <button className="btn sm" disabled={!sel.size || batch.isPending}
          onClick={() => confirm(`Apply review to ${sel.size} record(s)?`) && batch.mutate({ feedback_ids: [...sel], review_type: bRev, original_rating: bOrig, corrected_rating: bCorr })}>Apply review</button>
      </div>
      {!rows.length ? <Empty title="Nothing here" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th /><th>Question</th><th>Type</th><th>Review</th><th className="num">Orig ★</th><th className="num">Corr ★</th><th>Trust</th><th>User</th><th>Comment</th><th>When</th><th /></tr></thead>
            <tbody>{rows.slice(0, 300).map((r) => (
              <tr key={r.feedback_id}>
                <td><input type="checkbox" checked={sel.has(r.feedback_id)} onChange={() => toggleSel(r.feedback_id)} /></td>
                <td style={{ maxWidth: 420 }}><div className="truncate" title={r.question}>{r.question || <span className="faint">(no question)</span>}</div>{r.correct_answer && <div className="xs muted truncate">→ {r.correct_answer}</div>}</td>
                <td><span className="badge">{r.feedback_type || r.record_type}</span></td>
                <td className="xs muted">{r.review_type || "—"}</td>
                <td className="num tnum">{r.original_rating !== "" && r.original_rating != null ? r.original_rating : "—"}</td>
                <td className="num tnum">{r.corrected_rating !== "" && r.corrected_rating != null ? r.corrected_rating : "—"}</td>
                <td>{r.master_rating === "1" ? <span className="badge ok">Trusted</span> : r.master_rating === "0" ? <span className="badge danger">Excluded</span> : <span className="badge warn">Pending</span>}</td>
                <td className="xs muted">{r.username || (r.user_id || "").slice(0, 12) || "—"}</td>
                <td className="xs muted" style={{ maxWidth: 160 }}><div className="truncate" title={r.user_comment || ""}>{r.user_comment ? r.user_comment.slice(0, 60) : "—"}</div></td>
                <td className="xs muted">{fmtDate(r.timestamp || r.created_at)}</td>
                <td className="num"><button className="btn sm ghost" onClick={() => { setOpen(r); setRevType(r.review_type || "accuracy"); setOrigR(r.original_rating != null && r.original_rating !== "" ? Number(r.original_rating) : null); setCorrR(r.corrected_rating != null && r.corrected_rating !== "" ? Number(r.corrected_rating) : null); }}>Review</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {open && (
        <Dialog title="Review feedback" onClose={() => setOpen(null)} wide>
          <div className="stack">
            <Field label="Question"><div className="small" style={{ whiteSpace: "pre-wrap" }}>{open.question}</div></Field>
            {open.original_answer && <Field label="Original answer"><div className="small muted" style={{ whiteSpace: "pre-wrap", maxHeight: 180, overflowY: "auto" }}>{open.original_answer}</div></Field>}
            {open.correct_answer && <Field label="Suggested answer"><div className="small" style={{ whiteSpace: "pre-wrap", maxHeight: 220, overflowY: "auto" }}>{open.correct_answer}</div></Field>}
            {open.user_comment && <Field label="Comment"><div className="small">{open.user_comment}</div></Field>}
            <div className="review-fields" style={{ overflowX: "auto" }}>
              {(() => {
                const LONG = new Set(["original_answer", "correct_answer", "context", "messages", "user_comment"]);
                const ORDER = ["feedback_type","record_type","feedback_id","review_type","original_rating","corrected_rating","rating","master_rating","user_id","username","timestamp","created_at","language","topic","tags","source_location","feedback_category","error_category","error-category"];
                const entries = Object.entries(open as Record<string, unknown>).filter(([k, v]) => !k.startsWith("_") && v !== "" && v != null && !["question","original_answer","correct_answer","user_comment"].includes(k));
                const rank = (k: string) => { const i = ORDER.indexOf(k); return i === -1 ? ORDER.length : i; };
                return entries.sort((a, b) => rank(a[0]) - rank(b[0])).map(([k, v]) => (
                  <div key={k} className="xs" style={{ marginBottom: 6 }}>
                    <b>{k.replace(/_/g, " ")}</b>
                    {LONG.has(k)
                      ? <div className="small muted" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 160, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6, padding: "6px 8px", marginTop: 2 }}>{String(v)}</div>
                      : <span className="muted">{": "}{typeof v === "string" && v.length > 500 ? v.slice(0, 500) + "…" : String(v)}</span>}
                  </div>
                ));
              })()}
            </div>
            <Field label="Review type">
              <select className="input" value={revType} onChange={(e) => setRevType(e.target.value)}>
                {REVIEW_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
            <Field label="Original answer rating (1–5)">
              <div className="row" role="radiogroup">
                {[1,2,3,4,5].map((n) => <button key={n} type="button" className="btn ghost sm" aria-pressed={origR === n} onClick={() => setOrigR(origR === n ? null : n)} style={origR === n ? { color: n <= 2 ? "var(--danger)" : n === 3 ? "#d9a514" : "var(--ok)", borderColor: "currentColor" } : undefined}>{n}</button>)}
              </div>
            </Field>
            <Field label="Corrected answer rating (1–5)">
              <div className="row" role="radiogroup">
                {[1,2,3,4,5].map((n) => <button key={n} type="button" className="btn ghost sm" aria-pressed={corrR === n} onClick={() => setCorrR(corrR === n ? null : n)} style={corrR === n ? { color: n <= 2 ? "var(--danger)" : n === 3 ? "#d9a514" : "var(--ok)", borderColor: "currentColor" } : undefined}>{n}</button>)}
              </div>
            </Field>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="btn" onClick={() => review.mutate({ id: open.feedback_id, review_type: revType, original_rating: origR, corrected_rating: corrR })}>Save review</button>
            </div>
            <p className="xs muted" style={{ margin: 0 }}>Trusted records with a suggested answer are added to the shared "Trusted feedback" collection and used as evidence in future answers.</p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="btn ghost" onClick={() => trust.mutate({ id: open.feedback_id, master_rating: null })}>Clear</button>
              <button className="btn danger" onClick={() => trust.mutate({ id: open.feedback_id, master_rating: 0 })}><X size={15} />Exclude</button>
              <button className="btn primary" onClick={() => trust.mutate({ id: open.feedback_id, master_rating: 1 })}><Check size={15} />Trust</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function RecoveryTab() {
  const qc = useQueryClient();
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["admin-recovery"], queryFn: () => api<{ requests: Recovery[] }>("/api/admin/recovery", { admin: true }) });
  const act = useMutation({
    mutationFn: (v: { id: string; approve: boolean }) => api<{ reset_token?: string }>(`/api/admin/recovery/${v.approve ? "approve" : "reject"}`, { body: { request_id: v.id }, admin: true }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["admin-recovery"] }); if (r.reset_token) setToken(r.reset_token); else toast("Request rejected"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  if (q.isLoading) return <SkeletonRows />;
  if (q.error) return <ErrorBox error={q.error} />;
  const rows = [...q.data!.requests].reverse();
  return (
    <>
      {!rows.length ? <Empty title="No recovery requests" /> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Requested</th><th>Account</th><th>Message</th><th>Status</th><th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.request_id}>
                <td className="xs muted">{fmtDate(r.timestamp)}</td>
                <td><b>{r.username || r.lookup_value}</b><div className="xs muted">{r.email}{r.contact_verified ? " · verified contact" : ""}</div></td>
                <td className="small" style={{ maxWidth: 300 }}>{r.request_message}</td>
                <td><span className={`badge ${r.request_status === "pending" ? "warn" : r.request_status === "approved" ? "ok" : ""}`}>{r.request_status}</span></td>
                <td className="num">{r.request_status === "pending" && <div className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                  <button className="btn ghost sm" onClick={() => act.mutate({ id: r.request_id, approve: false })}>Reject</button>
                  <button className="btn sm primary" onClick={() => act.mutate({ id: r.request_id, approve: true })}>Approve</button>
                </div>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {token && (
        <Dialog title="One-time reset token" onClose={() => setToken(null)}>
          <div className="stack">
            <p className="small" style={{ margin: 0 }}>Send this token to the user over a channel you trust (in person, phone, or a verified messaging app). They enter it under "I have a reset token" on the sign-in page. It is shown only once.</p>
            <div className="secret">{token}</div>
            <button className="btn" onClick={() => navigator.clipboard?.writeText(token)}>Copy token</button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function AuditTab() {
  const q = useQuery({ queryKey: ["admin-audit"], queryFn: () => api<{ events: Audit[] }>("/api/admin/audit", { admin: true }) });
  if (q.isLoading) return <SkeletonRows />;
  if (q.error) return <ErrorBox error={q.error} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>When</th><th>Action</th><th>Admin</th><th>Subject</th></tr></thead>
        <tbody>{q.data!.events.map((e) => (
          <tr key={e.audit_id}><td className="xs muted">{fmtDate(e.timestamp)}</td><td><span className="badge">{e.action}</span></td><td className="mono xs">{e.admin_user_id?.slice(0, 10)}</td><td className="mono xs">{(e.subject_user_id || e.request_id || "").slice(0, 16)}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

// Health, metrics and job queue for the Sydney overlay. Read-only.
function SystemTab() {
  const health = useQuery({ queryKey: ["admin-sydney-health"], queryFn: () => sydneyApi.health(), refetchInterval: 15000 });
  const cfg = useQuery({ queryKey: ["admin-sydney-config"], queryFn: () => sydneyApi.sydneyConfig(), staleTime: 60000 });
  const metrics = useQuery({ queryKey: ["admin-sydney-metrics"], queryFn: () => sydneyApi.metrics(), refetchInterval: 15000 });
  const jobs = useQuery({ queryKey: ["admin-sydney-jobs"], queryFn: () => sydneyApi.jobs(), refetchInterval: 15000 });
  const ready = (health.data as { ready?: boolean; status?: string } | undefined);
  const ok = ready?.ready ?? ready?.status === "ok";
  const counters = Object.entries((metrics.data ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === "number");
  return (
    <div className="stack" style={{ gap: "var(--space-6)" }}>
      <div className="grid grid-3">
        <div className="card kpi"><span className="kpi-label">Readiness</span>
          <span className="kpi-value" style={{ fontSize: "var(--text-lg)" }}>{health.isLoading ? "…" : health.error ? "Unavailable" : ok ? "Ready" : "Not ready"}</span>
          <span className="xs muted">Checks database, daemon, index, embeddings and queue</span></div>
        <div className="card kpi"><span className="kpi-label">Job queue</span>
          <span className="kpi-value tnum" style={{ fontSize: "var(--text-lg)" }}>{jobs.data ? String((jobs.data as Record<string, unknown>).queue_depth ?? "—") : "—"}</span>
          <span className="xs muted">Jobs waiting</span></div>
        <div className="card kpi"><span className="kpi-label">Counters</span>
          <span className="kpi-value tnum" style={{ fontSize: "var(--text-lg)" }}>{counters.length}</span>
          <span className="xs muted">Reported by /metrics</span></div>
      </div>
      {cfg.data && (
        <div className="card stack" style={{ marginBottom: "var(--space-4)" }}>
          <h2 className="card-title">Feature flags · sydney {cfg.data.version}</h2>
          <div className="row" style={{ gap: "var(--space-2)" }}>
            {Object.entries(cfg.data.flags).map(([k, v]) => (
              <span key={k} className={`badge ${v ? "ok" : ""}`}>{k.replace(/^sydney_/, "").replace(/_v1$/, "")}{v ? "" : " ·off"}</span>
            ))}
          </div>
        </div>
      )}
      <ErrorBox error={health.error ?? metrics.error ?? jobs.error ?? cfg.error} />
      <div className="card stack">
        <h2 className="card-title">Metrics</h2>
        {counters.length ? <div className="table-wrap"><table className="table"><thead><tr><th>Counter</th><th className="num">Value</th></tr></thead>
          <tbody>{counters.map(([k, v]) => <tr key={k}><td className="mono small">{k}</td><td className="num tnum">{String(v)}</td></tr>)}</tbody></table></div>
          : <p className="small muted" style={{ margin: 0 }}>No counters reported yet.</p>}
      </div>
      <div className="card stack">
        <h2 className="card-title">Recent jobs</h2>
        <pre className="mono xs" style={{ whiteSpace: "pre-wrap", margin: 0, maxHeight: 280, overflow: "auto" }}>{jobs.data ? JSON.stringify(jobs.data, null, 2) : "Loading…"}</pre>
      </div>
    </div>
  );
}

export default function AdminPage() {
  const [unlocked, setUnlocked] = useState(hasAdminKey());
  const [tab, setTab] = useState<"users" | "feedback" | "recovery" | "audit" | "system">("users");
  const qc = useQueryClient();
  // if the key is rejected later (rotated), drop back to the unlock screen
  useEffect(() => qc.getQueryCache().subscribe((ev) => {
    const err = ev.query.state.error;
    if (err instanceof ApiError && err.status === 403 && String(ev.query.queryKey[0]).startsWith("admin-")) { setAdminKey(null); setUnlocked(false); }
  }), [qc]);
  return (
    <div className="page">
      <div className="page-head">
        <div><h1 className="page-title">Users &amp; trust</h1><p className="page-sub">Accounts, verified corrections, password recovery and the audit trail.</p></div>
        {unlocked && <button className="btn ghost sm" onClick={() => { setAdminKey(null); setUnlocked(false); }}><Lock size={14} />Lock</button>}
      </div>
      {!unlocked ? <Unlock onUnlocked={() => setUnlocked(true)} /> : (
        <>
          <div className="tabs" role="tablist" style={{ marginBottom: "var(--space-4)" }}>
            {([["users", "Users"], ["feedback", "Feedback trust"], ["recovery", "Recovery"], ["audit", "Audit log"], ["system", "System"]] as const).map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={`tab${tab === k ? " active" : ""}`} onClick={() => setTab(k)}>{l}</button>
            ))}
            <span className="grow" /><span className="badge ok"><ShieldCheck size={12} />Unlocked</span>
          </div>
          {tab === "users" ? <Users /> : tab === "feedback" ? <Feedback /> : tab === "recovery" ? <RecoveryTab /> : tab === "system" ? <SystemTab /> : <AuditTab />}
        </>
      )}
    </div>
  );
}
