import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { FlaskConical, Gauge } from "lucide-react";
import { api, type Collection } from "../api";
import { sydneyApi } from "../lib/sydneyApi";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, fmtMs, fmtNum, fmtPct, useToast } from "../ui";

interface Metrics {
  requests: { n: number; avg_latency: number | null; p50_latency: number | null; p95_latency: number | null; grounded_rate: number | null; contract_rate: number | null; errors: number | null; tokens: number | null;
    daily: { day: string; requests: number; avg_latency: number; grounded_rate: number | null; errors: number }[];
    by_mode: { mode: string; requests: number; avg_latency: number }[]; by_model: { model: string; requests: number; avg_latency: number }[] };
  feedback: { total: number; trusted: number; excluded: number; unverified: number; corrections: number; avg_rating: number | null; positive: number; negative: number };
  knowledge: { collections: number; documents: number; chunks: number; embedded_chunks: number };
  model: { backend: string; model: string };
}
interface Run { run_id: string; created_at: number; kind: string; name: string; summary: Record<string, unknown>; details?: { cases: Record<string, unknown>[] } }

// ---- system metrics (each card hides itself when its endpoint is unavailable) ----
interface MonitorOverview {
  version?: string; uptime_s?: number;
  model?: { backend?: string; model?: string; loaded?: boolean; last_error?: string | null };
  active_generations?: number; background_tasks?: number;
  counts?: { users?: number; active_api_keys?: number; knowledge?: Record<string, number> };
  metrics?: { n?: number; errors?: number | null; avg_latency?: number | null; p50_latency?: number | null; p95_latency?: number | null; grounded_rate?: number | null };
}
interface SydneyMetricsData {
  sydney?: boolean; requests?: number; errors?: number; retrievals?: number; generations?: number;
  jobs_enqueued?: number; jobs_succeeded?: number; jobs_failed?: number;
  average_latency_ms?: number; p95_latency_ms?: number;
}
interface SydneyJob { job_id: string; kind: string; status: string; attempts?: number; stage?: string | null; progress?: number | null }
interface SydneyJobsData { enabled?: boolean; workers?: number; running?: boolean; jobs?: SydneyJob[] }
interface LogSummary { window_s?: number; total?: number; errors?: number }

const axis = { stroke: "var(--text-faint)", fontSize: 11, tickLine: false, axisLine: false } as const;
const tip = { contentStyle: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }, labelStyle: { color: "var(--text-muted)" } };

function fmtVal(k: string, v: unknown) {
  if (v == null) return "—";
  if (typeof v !== "number") return String(v);
  if (k.includes("ms")) return fmtMs(v);
  if (["cases", "k"].includes(k)) return String(v);
  return v <= 1 ? fmtPct(v) : fmtNum(v);
}

function RunDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const run = useQuery({ queryKey: ["run", id], queryFn: () => api<Run>(`/api/eval/runs/${id}`) });
  const cases = run.data?.details?.cases ?? [];
  const cols = cases.length ? Object.keys(cases[0]).filter((k) => !["top", "answer"].includes(k)) : [];
  return (
    <Dialog title={run.data?.name ?? "Run"} onClose={onClose} wide>
      {run.isLoading ? <SkeletonRows /> : (
        <div className="stack">
          <div className="grid grid-4">{Object.entries(run.data?.summary ?? {}).filter(([, v]) => typeof v === "number").slice(0, 8).map(([k, v]) => (
            <div key={k} className="kpi card" style={{ padding: "var(--space-3)" }}><span className="kpi-label">{k}</span><span className="kpi-value tnum" style={{ fontSize: "var(--text-lg)" }}>{fmtVal(k, v)}</span></div>
          ))}</div>
          <div className="table-wrap" style={{ maxHeight: 420 }}>
            <table className="table"><thead><tr>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>{cases.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c} className={c === "question" ? "" : "tnum"} style={c === "question" ? { maxWidth: 360 } : undefined}>{c === "question" ? String(r[c]) : fmtVal(c, r[c])}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </Dialog>
  );
}

// ---- benchmark score helpers -------------------------------------------------
const asNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const pickKey = (s: Record<string, unknown>, prefix: string) => Object.keys(s).find((k) => k.startsWith(prefix));
const ndcg = (s: Record<string, unknown>) => { const k = pickKey(s, "ndcg"); return k ? asNum(s[k]) : null; };
const precisionAtK = (s: Record<string, unknown>) => { const k = pickKey(s, "precision"); return k ? asNum(s[k]) : null; };

interface MetricDef { label: string; value: (s: Record<string, unknown>) => number | null; fmt: (v?: number | null) => string; invert?: boolean }
const RETRIEVAL_METRICS: MetricDef[] = [
  { label: "Recall", value: (s) => asNum(s.recall), fmt: fmtPct },
  { label: "MRR", value: (s) => asNum(s.mrr), fmt: fmtPct },
  { label: "Hit rate", value: (s) => asNum(s.hit), fmt: fmtPct },
  { label: "nDCG", value: ndcg, fmt: fmtPct },
  { label: "Precision@k", value: precisionAtK, fmt: fmtPct },
];
const ANSWER_METRICS: MetricDef[] = [
  { label: "Contract pass", value: (s) => asNum(s.contract_pass_rate), fmt: fmtPct },
  { label: "Citations", value: (s) => asNum(s.citation_rate), fmt: fmtPct },
  { label: "Token F1", value: (s) => asNum(s.avg_f1), fmt: fmtPct },
  { label: "Grounding", value: (s) => asNum(s.avg_grounding), fmt: fmtPct },
  { label: "Source hit", value: (s) => asNum(s.source_hit_rate), fmt: fmtPct },
  { label: "Avg latency", value: (s) => asNum(s.avg_latency_ms), fmt: fmtMs, invert: true },
];

function Delta({ cur, prev, fmt, invert }: { cur: number | null; prev: number | null; fmt: (v?: number | null) => string; invert?: boolean }) {
  if (prev == null) return <span className="xs muted">first run</span>;
  if (cur == null) return <span className="xs muted">—</span>;
  const d = cur - prev;
  if (!d) return <span className="xs muted">±0</span>;
  const good = invert ? d < 0 : d > 0;
  return <span className={`badge ${good ? "ok" : "danger"}`}>{d > 0 ? "▲" : "▼"} {fmt(Math.abs(d))}</span>;
}

function LatestRunCard({ run, prev, defs, onOpen }: { run: Run; prev: Run | undefined; defs: MetricDef[]; onOpen: (id: string) => void }) {
  return (
    <div className="card stack" style={{ padding: "var(--space-3)" }}>
      <div className="row between" style={{ gap: 8 }}>
        <div className="truncate"><b className="small">{run.name}</b><div className="xs muted">{run.kind} · {fmtDate(run.created_at)}</div></div>
        <button type="button" className="btn ghost sm" onClick={() => onOpen(run.run_id)}>Details</button>
      </div>
      <div className="grid grid-3" style={{ gap: "var(--space-2) var(--space-3)" }}>
        {defs.map((d) => {
          const cur = d.value(run.summary);
          const pv = prev ? d.value(prev.summary) : null;
          return (
            <div key={d.label}>
              <div className="kpi-label">{d.label}</div>
              <div className="tnum" style={{ fontSize: "var(--text-base)", fontWeight: 600 }}>{d.fmt(cur)}</div>
              <Delta cur={cur} prev={pv} fmt={d.fmt} invert={d.invert} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

const fmtDay = (ts: number) => new Date(ts > 1e12 ? ts : ts * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const pctTick = (v: number) => `${Math.round(v * 100)}%`;

function RunTrends({ runs, onOpen }: { runs: Run[]; onOpen: (id: string) => void }) {
  const retrieval = runs.filter((r) => r.kind === "retrieval").slice().reverse(); // chronological
  const answers = runs.filter((r) => r.kind === "answers").slice().reverse();
  const retData = retrieval.map((r) => ({ t: fmtDay(r.created_at), recall: asNum(r.summary.recall), mrr: asNum(r.summary.mrr), hit: asNum(r.summary.hit) }));
  const ansData = answers.map((r) => ({ t: fmtDay(r.created_at), contract: asNum(r.summary.contract_pass_rate), f1: asNum(r.summary.avg_f1), grounding: asNum(r.summary.avg_grounding), citations: asNum(r.summary.citation_rate) }));

  return (
    <div className="stack" style={{ marginTop: "var(--space-6)" }}>
      <div className="grid grid-2">
        <div className="card"><h2 className="card-title">Retrieval scores over runs</h2>
          <div className="chart-box">{retData.length ? (
            <ResponsiveContainer><LineChart data={retData}><CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="t" {...axis} /><YAxis {...axis} width={44} domain={[0, 1]} tickFormatter={pctTick} />
              <Tooltip {...tip} formatter={(v) => fmtPct(Number(v))} /><Line type="monotone" dataKey="recall" name="Recall" stroke="var(--accent)" strokeWidth={2} dot={{ r: 3 }} connectNulls /><Line type="monotone" dataKey="mrr" name="MRR" stroke="var(--ok)" strokeWidth={2} dot={{ r: 3 }} connectNulls /><Line type="monotone" dataKey="hit" name="Hit" stroke="var(--warn)" strokeWidth={2} dot={{ r: 3 }} connectNulls />
            </LineChart></ResponsiveContainer>
          ) : <Empty title="No retrieval runs yet" />}</div>
        </div>
        <div className="card"><h2 className="card-title">Answer quality over runs</h2>
          <div className="chart-box">{ansData.length ? (
            <ResponsiveContainer><LineChart data={ansData}><CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="t" {...axis} /><YAxis {...axis} width={44} domain={[0, 1]} tickFormatter={pctTick} />
              <Tooltip {...tip} formatter={(v) => fmtPct(Number(v))} /><Line type="monotone" dataKey="contract" name="Contract" stroke="var(--accent)" strokeWidth={2} dot={{ r: 3 }} connectNulls /><Line type="monotone" dataKey="f1" name="Token F1" stroke="var(--ok)" strokeWidth={2} dot={{ r: 3 }} connectNulls /><Line type="monotone" dataKey="grounding" name="Grounding" stroke="var(--warn)" strokeWidth={2} dot={{ r: 3 }} connectNulls /><Line type="monotone" dataKey="citations" name="Citations" stroke="var(--danger)" strokeWidth={2} dot={{ r: 3 }} connectNulls />
            </LineChart></ResponsiveContainer>
          ) : <Empty title="No answer runs yet" />}</div>
        </div>
      </div>

      <div className="grid grid-2">
        <div className="card"><h2 className="card-title">Retrieval run history</h2>
          {retrieval.length ? (
            <div className="table-wrap" style={{ border: 0, maxHeight: 360 }}>
              <table className="table"><thead><tr><th>When</th><th>Suite</th><th className="num">Cases</th><th>Recall</th><th>MRR</th><th>Hit</th><th>nDCG</th><th>Avg</th></tr></thead>
                <tbody>{retrieval.map((r) => {
                  const s = r.summary;
                  return (
                    <tr key={r.run_id} style={{ cursor: "pointer" }} onClick={() => onOpen(r.run_id)}>
                      <td className="xs muted">{fmtDate(r.created_at)}</td>
                      <td><b className="small">{r.name}</b><div className="xs muted">{String(s.mode ?? "")} · k={String(s.k ?? "—")}</div></td>
                      <td className="tnum small">{fmtNum(asNum(s.cases) ?? undefined)}</td>
                      <td className="tnum small">{fmtPct(asNum(s.recall))}</td>
                      <td className="tnum small">{fmtPct(asNum(s.mrr))}</td>
                      <td className="tnum small">{fmtPct(asNum(s.hit))}</td>
                      <td className="tnum small">{fmtPct(ndcg(s))}</td>
                      <td className="tnum small">{fmtMs(asNum(s.avg_ms) ?? undefined)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          ) : <Empty title="No retrieval runs yet" />}
        </div>
        <div className="card"><h2 className="card-title">Answer run history</h2>
          {answers.length ? (
            <div className="table-wrap" style={{ border: 0, maxHeight: 360 }}>
              <table className="table"><thead><tr><th>When</th><th>Suite</th><th className="num">Cases</th><th>Contract</th><th>Cite</th><th>F1</th><th>Ground</th><th>Src hit</th><th>Latency</th></tr></thead>
                <tbody>{answers.map((r) => {
                  const s = r.summary;
                  return (
                    <tr key={r.run_id} style={{ cursor: "pointer" }} onClick={() => onOpen(r.run_id)}>
                      <td className="xs muted">{fmtDate(r.created_at)}</td>
                      <td><b className="small">{r.name}</b></td>
                      <td className="tnum small">{fmtNum(asNum(s.cases) ?? undefined)}</td>
                      <td className="tnum small">{fmtPct(asNum(s.contract_pass_rate))}</td>
                      <td className="tnum small">{fmtPct(asNum(s.citation_rate))}</td>
                      <td className="tnum small">{fmtPct(asNum(s.avg_f1))}</td>
                      <td className="tnum small">{fmtPct(asNum(s.avg_grounding))}</td>
                      <td className="tnum small">{fmtPct(asNum(s.source_hit_rate))}</td>
                      <td className="tnum small">{fmtMs(asNum(s.avg_latency_ms) ?? undefined)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          ) : <Empty title="No answer runs yet" />}
        </div>
      </div>
    </div>
  );
}

// ---- system metrics -----------------------------------------------------------
const fmtUptime = (s: number) => s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.max(1, Math.floor(s / 60))}m`;
const jobBadge = (status: string) => {
  const s = status.toLowerCase();
  const cls = s === "succeeded" || s === "success" || s === "completed" ? "ok" : s === "failed" || s === "error" ? "danger" : s === "running" ? "accent" : s === "queued" || s === "pending" ? "warn" : "";
  return <span className={`badge ${cls}`}>{status}</span>;
};

function SystemMetrics() {
  const monitor = useQuery({ queryKey: ["sys-monitor"], queryFn: () => api<MonitorOverview>("/api/admin/monitor/overview"), refetchInterval: 30_000, retry: false });
  const sydneyM = useQuery({ queryKey: ["sys-sydney-metrics"], queryFn: async () => (await sydneyApi.metrics()) as unknown as SydneyMetricsData, retry: false, staleTime: 30_000 });
  const sydneyJ = useQuery({ queryKey: ["sys-sydney-jobs"], queryFn: async () => (await sydneyApi.jobs()) as unknown as SydneyJobsData, refetchInterval: 30_000, retry: false });
  const logs = useQuery({ queryKey: ["sys-logs-summary"], queryFn: () => api<LogSummary>("/api/logs/summary?window=86400"), refetchInterval: 60_000, retry: false });

  const cards: ReactNode[] = [];
  const mo = monitor.data;
  if (mo) cards.push(
    <div key="backend" className="card" style={{ padding: "var(--space-3)" }}>
      <h2 className="card-title" style={{ fontSize: "var(--text-base)" }}>Backend</h2>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Model</span><span className="tnum truncate" style={{ maxWidth: "60%" }}>{mo.model?.model || "—"}{mo.model?.loaded === false ? " (not loaded)" : ""}</span></div>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Uptime</span><span className="tnum">{mo.uptime_s != null ? fmtUptime(mo.uptime_s) : "—"}</span></div>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Active / tasks</span><span className="tnum">{mo.active_generations ?? 0} · {mo.background_tasks ?? 0}</span></div>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Requests 24h</span><span className="tnum">{fmtNum(mo.metrics?.n ?? undefined, 0)} · {mo.metrics?.errors ?? 0} err</span></div>
      {mo.model?.last_error ? <div className="badge danger" style={{ marginTop: 6 }}>{mo.model.last_error}</div> : null}
    </div>,
  );
  const sm = sydneyM.data;
  if (sm?.sydney) cards.push(
    <div key="sydney" className="card" style={{ padding: "var(--space-3)" }}>
      <h2 className="card-title" style={{ fontSize: "var(--text-base)" }}>Sydney overlay</h2>
      {[["Requests", sm.requests], ["Errors", sm.errors], ["Retrievals", sm.retrievals], ["Generations", sm.generations]].map(([l, v]) => (
        <div key={l} className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">{l}</span><span className="tnum">{fmtNum(v as number | undefined, 0)}</span></div>
      ))}
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Jobs ok / fail</span><span className="tnum">{fmtNum(sm.jobs_succeeded, 0)} / {fmtNum(sm.jobs_failed, 0)}</span></div>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Latency avg / p95</span><span className="tnum">{fmtMs(sm.average_latency_ms)} · {fmtMs(sm.p95_latency_ms)}</span></div>
    </div>,
  );
  const sj = sydneyJ.data;
  if (sj) {
    const jobs = sj.jobs ?? [];
    const counts = jobs.reduce<Record<string, number>>((acc, j) => { const k = (j.status || "unknown").toLowerCase(); acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
    cards.push(
      <div key="jobs" className="card" style={{ padding: "var(--space-3)" }}>
        <h2 className="card-title" style={{ fontSize: "var(--text-base)" }}>Sydney jobs</h2>
        <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Workers</span><span className="tnum">{sj.workers ?? "—"} {sj.running ? <span className="badge ok">running</span> : <span className="badge">stopped</span>}</span></div>
        <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Recent jobs</span><span className="tnum small">{Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(" · ") || "none"}</span></div>
        {jobs.slice(0, 5).map((j) => (
          <div key={j.job_id} className="row between small" style={{ padding: "4px 0", borderTop: "1px solid var(--border)" }}>
            <span className="truncate" style={{ maxWidth: "65%" }}>{j.kind}{j.stage ? ` · ${j.stage}` : ""}</span>
            <span className="row" style={{ gap: 6 }}>{jobBadge(j.status)}{j.attempts ? <span className="xs muted tnum">×{j.attempts}</span> : null}</span>
          </div>
        ))}
      </div>,
    );
  }
  const ls = logs.data;
  if (ls) cards.push(
    <div key="logs" className="card" style={{ padding: "var(--space-3)" }}>
      <h2 className="card-title" style={{ fontSize: "var(--text-base)" }}>Activity · 24h</h2>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Events</span><span className="tnum">{fmtNum(ls.total, 0)}</span></div>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Errors (≥400)</span><span className="tnum">{fmtNum(ls.errors, 0)}</span></div>
      <div className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="muted">Error rate</span><span className="tnum">{ls.total ? fmtPct((ls.errors ?? 0) / ls.total) : "—"}</span></div>
    </div>,
  );
  if (!cards.length) return null;
  return (
    <div className="card" style={{ marginTop: "var(--space-6)", padding: "var(--space-3)" }}>
      <h2 className="card-title">System</h2>
      <div className="grid grid-2" style={{ gap: "var(--space-3)" }}>{cards}</div>
    </div>
  );
}

export default function EvalPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [days, setDays] = useState(7);
  const [tab, setTab] = useState<"retrieval" | "answers">("retrieval");
  const [cids, setCids] = useState<string[]>([]);
  const [k, setK] = useState(5);
  const [mode, setMode] = useState("standard");
  const [autoCases, setAutoCases] = useState(30);
  const [casesText, setCasesText] = useState("");
  const [openRun, setOpenRun] = useState<string | null>(null);

  const metrics = useQuery({ queryKey: ["metrics", days], queryFn: () => api<Metrics>(`/api/eval/metrics?days=${days}`) });
  const runs = useQuery({ queryKey: ["runs"], queryFn: () => api<Run[]>("/api/eval/runs") });
  const collections = useQuery({ queryKey: ["collections"], queryFn: () => api<Collection[]>("/api/knowledge/collections") });

  function parseCases() {
    const t = casesText.trim();
    if (!t) return null;
    if (t.startsWith("[")) return JSON.parse(t);
    return t.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
      const [question, expected_answer] = l.split("\t");
      return expected_answer ? { question, expected_answer } : { question };
    });
  }
  const run = useMutation({
    mutationFn: () => {
      const cases = parseCases();
      return tab === "retrieval"
        ? api<Run>("/api/eval/retrieval", { body: { collection_ids: cids, cases, auto_cases: autoCases, k, mode } })
        : api<Run>("/api/eval/answers", { body: { collection_ids: cids, cases: cases ?? [], max_new_tokens: 384 } });
    },
    onSuccess: (r) => { toast("Evaluation complete"); qc.invalidateQueries({ queryKey: ["runs"] }); setOpenRun(r.run_id); },
  });

  const m = metrics.data;
  const runList = runs.data ?? [];
  return (
    <div className="page">
      <div className="page-head">
        <div><h1 className="page-title">Evaluation</h1><p className="page-sub">Live quality and latency, plus repeatable benchmarks for retrieval and answers.</p></div>
        <select className="select" style={{ width: "auto" }} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          <option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
        </select>
      </div>

      {metrics.isLoading ? <SkeletonRows n={6} /> : metrics.error ? <ErrorBox error={metrics.error} /> : m && (
        <>
          <div className="grid grid-4">
            <div className="card kpi"><span className="kpi-label">Requests</span><span className="kpi-value tnum">{m.requests.n.toLocaleString()}</span><span className="xs muted">{m.requests.errors ?? 0} errors</span></div>
            <div className="card kpi"><span className="kpi-label">Latency p50 / p95</span><span className="kpi-value tnum">{fmtMs(m.requests.p50_latency)}</span><span className="xs muted tnum">p95 {fmtMs(m.requests.p95_latency)}</span></div>
            <div className="card kpi"><span className="kpi-label">Grounded answers</span><span className="kpi-value tnum">{fmtPct(m.requests.grounded_rate)}</span><span className="xs muted">Contract pass {fmtPct(m.requests.contract_rate)}</span></div>
            <div className="card kpi"><span className="kpi-label">User feedback</span><span className="kpi-value tnum">{m.feedback.positive}<span className="muted" style={{ fontSize: "var(--text-base)" }}> / {m.feedback.negative}</span></span><span className="xs muted">{m.feedback.corrections} corrections · {m.feedback.trusted} trusted</span></div>
          </div>
          <div className="grid grid-2" style={{ marginTop: "var(--space-4)" }}>
            <div className="card"><h2 className="card-title">Requests per day</h2>
              <div className="chart-box">{m.requests.daily.length ? (
                <ResponsiveContainer><BarChart data={m.requests.daily}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="day" {...axis} /><YAxis {...axis} width={32} allowDecimals={false} /><Tooltip {...tip} cursor={{ fill: "var(--surface-2)" }} /><Bar dataKey="requests" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={36} /></BarChart></ResponsiveContainer>
              ) : <Empty title="No requests in this period" />}</div>
            </div>
            <div className="card"><h2 className="card-title">Average latency</h2>
              <div className="chart-box">{m.requests.daily.length ? (
                <ResponsiveContainer><LineChart data={m.requests.daily}><CartesianGrid stroke="var(--border)" vertical={false} /><XAxis dataKey="day" {...axis} /><YAxis {...axis} width={60} tickFormatter={(v) => fmtMs(v)} /><Tooltip {...tip} formatter={(v) => fmtMs(Number(v))} /><Line type="monotone" dataKey="avg_latency" name="Avg latency" stroke="var(--accent)" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer>
              ) : <Empty title="No data yet" />}</div>
            </div>
          </div>
          <div className="grid grid-3" style={{ marginTop: "var(--space-4)" }}>
            <div className="card"><h2 className="card-title">By model</h2>{m.requests.by_model.length ? m.requests.by_model.map((r) => <div key={r.model} className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span className="mono truncate">{r.model}</span><span className="tnum muted">{r.requests} · {fmtMs(r.avg_latency)}</span></div>) : <p className="small muted">No data</p>}</div>
            <div className="card"><h2 className="card-title">By mode</h2>{m.requests.by_mode.length ? m.requests.by_mode.map((r) => <div key={r.mode} className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span>{r.mode}</span><span className="tnum muted">{r.requests} · {fmtMs(r.avg_latency)}</span></div>) : <p className="small muted">No data</p>}</div>
            <div className="card"><h2 className="card-title">Knowledge</h2>
              {[["Collections", m.knowledge.collections], ["Documents", m.knowledge.documents], ["Passages", m.knowledge.chunks], ["With embeddings", m.knowledge.embedded_chunks]].map(([l, v]) => <div key={l} className="row between small" style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}><span>{l}</span><span className="tnum">{Number(v).toLocaleString()}</span></div>)}
            </div>
          </div>
        </>
      )}

      <div className="grid grid-2" style={{ marginTop: "var(--space-8)", alignItems: "start" }}>
        <div className="card stack">
          <h2 className="card-title"><FlaskConical size={16} />Run a benchmark</h2>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "retrieval"} className={`tab${tab === "retrieval" ? " active" : ""}`} onClick={() => setTab("retrieval")}>Retrieval</button>
            <button role="tab" aria-selected={tab === "answers"} className={`tab${tab === "answers" ? " active" : ""}`} onClick={() => setTab("answers")}>Answers</button>
          </div>
          <p className="small muted" style={{ margin: 0 }}>{tab === "retrieval"
            ? "Measures precision@k, recall, MRR and nDCG. Leave cases empty to sample Q&A records from the collections and check each one retrieves itself."
            : "Runs each question through the full pipeline and scores citations, contract compliance, grounding, latency and token F1 against expected answers."}</p>
          <ErrorBox error={run.error} />
          <Field label="Collections">
            <div className="stack" style={{ gap: 4, maxHeight: 160, overflowY: "auto" }}>
              {(collections.data ?? []).map((c) => (
                <label key={c.collection_id} className="check"><input type="checkbox" checked={cids.includes(c.collection_id)} onChange={(e) => setCids((x) => e.target.checked ? [...x, c.collection_id] : x.filter((y) => y !== c.collection_id))} />{c.name} <span className="xs faint tnum">({c.chunks})</span></label>
              ))}
            </div>
          </Field>
          {tab === "retrieval" && (
            <div className="grid grid-3">
              <Field label="k"><input className="input" type="number" min={1} max={50} value={k} onChange={(e) => setK(Number(e.target.value))} /></Field>
              <Field label="Mode"><select className="select" value={mode} onChange={(e) => setMode(e.target.value)}><option value="fast">Fast</option><option value="standard">Standard</option><option value="deep">Deep</option></select></Field>
              <Field label="Auto cases"><input className="input" type="number" min={1} max={500} value={autoCases} onChange={(e) => setAutoCases(Number(e.target.value))} /></Field>
            </div>
          )}
          <Field label={tab === "retrieval" ? "Cases (optional)" : "Cases"} hint='One question per line, optionally followed by a tab and the expected answer. Or paste JSON: [{"question","expected_answer","relevant":[…]}]'>
            <textarea className="textarea mono" rows={5} value={casesText} onChange={(e) => setCasesText(e.target.value)} style={{ fontSize: "var(--text-xs)" }} />
          </Field>
          <button className="btn primary" disabled={run.isPending || (tab === "retrieval" ? !cids.length : !casesText.trim())} onClick={() => run.mutate()}>
            <Gauge size={15} />{run.isPending ? "Running…" : "Run evaluation"}
          </button>
        </div>

        <div className="card stack">
          <h2 className="card-title">Latest results</h2>
          {runs.isLoading ? <SkeletonRows n={3} /> : !runList.length ? <p className="small muted" style={{ margin: 0 }}>No runs yet — run a benchmark to see scores here.</p> : (
            <div className="stack" style={{ gap: "var(--space-3)" }}>
              {(["retrieval", "answers"] as const).map((kind) => {
                const ofKind = runList.filter((r) => r.kind === kind);
                if (!ofKind.length) return null;
                return <LatestRunCard key={kind} run={ofKind[0]} prev={ofKind[1]} defs={kind === "retrieval" ? RETRIEVAL_METRICS : ANSWER_METRICS} onOpen={setOpenRun} />;
              })}
            </div>
          )}
        </div>
      </div>
      {runList.length ? <RunTrends runs={runList} onOpen={setOpenRun} /> : null}
      <SystemMetrics />
      {openRun && <RunDialog id={openRun} onClose={() => setOpenRun(null)} />}
    </div>
  );
}
