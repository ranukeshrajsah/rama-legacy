// V4 Research — deep-research composer + 15-stage pipeline progress + results.
// Gated by /api/v4/health (App.tsx V4Route). The /api/v4/research surface may
// not be mounted yet — every failure degrades to an "unavailable" state.

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2, ChevronRight, CircleDashed, FlaskConical, Loader2,
  Play, Square, XCircle,
} from "lucide-react";
import {
  RESEARCH_STAGES, isV4Unavailable, useV4Health, v4Api,
  type V4Claim, type V4ResearchMode, type V4ResearchRun,
} from "../lib/v4Api";
import { RelatedSourcesDrawer, normalizeRelatedSources } from "../components/v4/RelatedSourcesDrawer";
import { Empty, ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";

const MODES: { id: V4ResearchMode; label: string; hint: string }[] = [
  { id: "quick", label: "Quick", hint: "Fast search, minimal fetching" },
  { id: "deep", label: "Deep", hint: "Multi-provider crawl + synthesis" },
  { id: "exact", label: "Exact", hint: "Phrase-precise retrieval" },
  { id: "historical", label: "Historical", hint: "Archive + dated sources" },
];

const RUNNING = new Set(["queued", "running", "planned", "awaiting_approval", "evidence", "report"]);

function stageState(run: V4ResearchRun, idx: number): { status: string; detail?: string } {
  const stages = run.stages ?? [];
  // Prefer backend-reported stage entries when present.
  const reported = stages.find((s) => {
    const key = (s.key ?? s.id ?? s.title ?? s.name ?? "").toLowerCase();
    return key.includes(RESEARCH_STAGES[idx].toLowerCase().split(" ")[0])
      || (s.title ?? "").toLowerCase() === RESEARCH_STAGES[idx].toLowerCase();
  });
  if (reported?.status) {
    const detail = reported.detail ?? (typeof reported.description === "string" ? reported.description : undefined);
    return { status: reported.status, detail };
  }
  if (stages.length) {
    const s = stages[idx];
    if (s) return { status: s.status ?? "pending", detail: s.detail };
  }
  // Derive from run-level progress when the backend doesn't expose stages.
  const total = typeof run.progress === "number" ? run.progress : null;
  if (total != null) {
    const pct = total <= 1 ? total * 100 : total;
    const per = 100 / RESEARCH_STAGES.length;
    if (pct >= (idx + 1) * per) return { status: "done" };
    if (pct >= idx * per) return { status: "running" };
    return { status: "pending" };
  }
  if (run.status === "succeeded") return { status: "done" };
  if (run.status === "failed" || run.status === "cancelled") {
    // mark up to the reported stage index as done, current as failed
    const cur = typeof run.stage === "string" ? run.stage.toLowerCase() : "";
    const hit = RESEARCH_STAGES.findIndex((s) => s.toLowerCase() === cur || cur.includes(s.toLowerCase().split(" ")[0]));
    if (hit >= 0) return idx < hit ? { status: "done" } : idx === hit ? { status: "failed" } : { status: "pending" };
    return idx === 0 ? { status: "failed" } : { status: "done" };
  }
  if (RUNNING.has(run.status ?? "")) {
    const cur = typeof run.stage === "string" ? run.stage.toLowerCase() : "";
    const hit = RESEARCH_STAGES.findIndex((s) => s.toLowerCase() === cur || cur.includes(s.toLowerCase().split(" ")[0]));
    if (hit >= 0) return idx < hit ? { status: "done" } : idx === hit ? { status: "running" } : { status: "pending" };
    return idx === 0 ? { status: "running" } : { status: "pending" };
  }
  return { status: "pending" };
}

function StageIcon({ status }: { status: string }) {
  if (status === "done" || status === "succeeded" || status === "completed") return <CheckCircle2 size={15} style={{ color: "var(--ok, #3f6d3a)" }} />;
  if (status === "running" || status === "active") return <Loader2 size={15} style={{ color: "var(--accent)" }} />;
  if (status === "failed" || status === "error") return <XCircle size={15} style={{ color: "var(--danger, #a3302a)" }} />;
  if (status === "skipped") return <CircleDashed size={15} className="muted" />;
  return <CircleDashed size={15} className="muted" />;
}

function PipelineView({ run }: { run: V4ResearchRun }) {
  return (
    <ol className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 2 }}>
      {RESEARCH_STAGES.map((label, i) => {
        const st = stageState(run, i);
        const active = st.status === "running" || st.status === "active";
        return (
          <li key={label} className="row" style={{ gap: 10, padding: "5px 8px", borderRadius: 8, background: active ? "var(--accent-soft, rgba(164,70,43,.08))" : "transparent" }}>
            <StageIcon status={st.status} />
            <span className="small" style={{ flex: 1, fontWeight: active ? 600 : 400, opacity: st.status === "pending" ? 0.55 : 1 }}>
              {i + 1}. {label}
            </span>
            {st.detail && <span className="xs muted" style={{ maxWidth: "30ch", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{st.detail}</span>}
            <span className={`badge ${st.status === "done" || st.status === "succeeded" ? "ok" : st.status === "failed" ? "danger" : active ? "accent" : ""}`}>
              {st.status}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ClaimsCard({ claims }: { claims: (V4Claim | Record<string, unknown>)[] }) {
  if (!claims.length) return null;
  return (
    <div className="card">
      <h2 className="card-title">Claims ({claims.length})</h2>
      <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
        {claims.map((c, i) => {
          const cc = c as V4Claim & Record<string, unknown>;
          const text = cc.statement ?? cc.text ?? cc.claim ?? JSON.stringify(c);
          const status = cc.validation_status ?? cc.status;
          return (
            <li key={cc.claim_id ?? cc.id ?? i} className="small" style={{ marginBottom: 6 }}>
              {typeof text === "string" ? text : String(text)}
              {status ? <span className={`badge ${status === "validated" || status === "supported" ? "ok" : status === "contradicted" || status === "unsupported" ? "danger" : "warn"}`} style={{ marginLeft: 8 }}>{String(status).replace(/_/g, " ")}</span> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RunDetail({ runId }: { runId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const runQ = useQuery({
    queryKey: ["v4-research-run", runId],
    queryFn: () => v4Api.getResearchRun(runId),
    enabled: health.available,
    retry: false,
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return s && RUNNING.has(s) ? 2000 : false;
    },
  });
  const cancel = useMutation({
    mutationFn: () => v4Api.cancelResearchRun(runId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["v4-research-run", runId] }); toast("Run cancelled", "info"); },
    onError: (e) => toast(e instanceof Error ? e.message : "Cancel failed", "error"),
  });

  const run = runQ.data;
  const sources = useMemo(() => normalizeRelatedSources(run?.sources ?? []), [run?.sources]);
  const claims = (run?.claims ?? []) as (V4Claim | Record<string, unknown>)[];
  const answer = run?.answer ?? run?.report ?? run?.summary;
  const running = run ? RUNNING.has(run.status ?? "") : false;

  if (runQ.isLoading) return <SkeletonRows n={6} />;
  if (!run) {
    return (
      <Empty title={isV4Unavailable(runQ.error) ? "Research runs unavailable" : "Run not found"}>
        {isV4Unavailable(runQ.error)
          ? "The /api/v4/research surface is not mounted on this server."
          : runQ.error instanceof Error ? runQ.error.message : undefined}
      </Empty>
    );
  }

  return (
    <div className="stack" style={{ gap: "var(--space-4, 16px)" }}>
      <div className="card">
        <div className="row between" style={{ flexWrap: "wrap", gap: 8 }}>
          <div>
            <div className="row" style={{ gap: 8 }}>
              <h2 className="card-title" style={{ margin: 0 }}>{run.query ?? run.question ?? "Research run"}</h2>
              {run.mode && <span className="badge accent">{run.mode}</span>}
            </div>
            <div className="small muted" style={{ marginTop: 4 }}>
              {run.status ?? "unknown"} · started {run.created_at ? fmtDate(run.created_at) : "—"}
              {typeof run.progress === "number" ? ` · ${Math.round(run.progress <= 1 ? run.progress * 100 : run.progress)}%` : ""}
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {running && (
              <button className="btn ghost sm" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                <Square size={13} /> Cancel
              </button>
            )}
          </div>
        </div>
        {run.error && <div className="alert error" role="alert" style={{ marginTop: 10 }}>{run.error}</div>}
      </div>

      <div className="card">
        <h2 className="card-title"><ChevronRight size={15} style={{ verticalAlign: -2 }} /> Pipeline</h2>
        <PipelineView run={run} />
      </div>

      {answer && !running && (
        <div className="card">
          <h2 className="card-title">Report</h2>
          <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{answer}</div>
        </div>
      )}

      <ClaimsCard claims={claims} />

      <div className="card">
        <h2 className="card-title">Sources</h2>
        <RelatedSourcesDrawer sources={sources} searchedAt={run.updated_at ?? run.created_at} />
        {sources.length === 0 && <p className="small muted" style={{ margin: 0 }}>{running ? "Sources appear as the pipeline fetches them." : "No sources recorded for this run."}</p>}
      </div>
    </div>
  );
}

export default function Research() {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<V4ResearchMode>("deep");
  const [limit, setLimit] = useState(10);
  const [activeRun, setActiveRun] = useState<string | null>(null);

  const runsQ = useQuery({
    queryKey: ["v4-research-runs"],
    queryFn: () => v4Api.listResearchRuns({ limit: 20 }),
    enabled: health.available && !activeRun,
    retry: false,
  });
  const start = useMutation({
    mutationFn: () => v4Api.startResearch({ query: query.trim(), mode, limit }),
    onSuccess: (run) => {
      const id = run.run_id ?? run.id;
      qc.invalidateQueries({ queryKey: ["v4-research-runs"] });
      if (id) setActiveRun(id);
      else toast("Research run started", "info");
    },
    onError: (e) => toast(isV4Unavailable(e) ? "Research endpoint unavailable" : (e instanceof Error ? e.message : "Run failed"), "error"),
  });

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Research</h1></div>
        <Empty title="V4 research unavailable" icon={<FlaskConical size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const runs = runsQ.data?.runs ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Research</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Deep web research runs through the 15-stage OWIS pipeline.</p>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title"><Play size={15} style={{ verticalAlign: -2 }} /> New run</h2>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (query.trim()) start.mutate(); }}>
          <ErrorBox error={start.error} />
          <Field label="Research question">
            <textarea className="input" rows={3} required value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. What changed in EU AI Act enforcement in 2026?" />
          </Field>
          <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
            <Field label="Mode">
              <select className="input" value={mode} onChange={(e) => setMode(e.target.value as V4ResearchMode)} style={{ minWidth: 140 }}>
                {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </Field>
            <Field label="Result limit">
              <input className="input" type="number" min={1} max={50} value={limit} onChange={(e) => setLimit(Math.max(1, Math.min(50, Number(e.target.value) || 10)))} style={{ width: 90 }} />
            </Field>
            <button className="btn primary" disabled={!query.trim() || start.isPending}>
              {start.isPending ? "Starting…" : "Run research"}
            </button>
            {activeRun && <button type="button" className="btn ghost" onClick={() => setActiveRun(null)}>Back to runs</button>}
          </div>
          <p className="xs muted" style={{ margin: 0 }}>{MODES.find((m) => m.id === mode)?.hint}</p>
        </form>
      </div>

      {activeRun ? (
        <RunDetail runId={activeRun} />
      ) : (
        <div className="card">
          <h2 className="card-title">Recent runs ({runs.length})</h2>
          {runsQ.isLoading ? <SkeletonRows n={4} /> : runsQ.error ? (
            <Empty title={isV4Unavailable(runsQ.error) ? "Research endpoint unavailable" : "Could not load runs"}>
              {runsQ.error instanceof Error ? runsQ.error.message : undefined}
            </Empty>
          ) : runs.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>No research runs yet — start one above.</p>
          ) : (
            runs.map((r, i) => {
              const id = r.run_id ?? r.id ?? "";
              return (
                <button key={id || i} type="button" className="row between"
                  style={{ width: "100%", padding: "10px 4px", borderTop: "1px solid var(--border)", background: "none", borderLeft: 0, borderRight: 0, borderBottom: 0, cursor: "pointer", textAlign: "left", color: "inherit" }}
                  onClick={() => id && setActiveRun(id)}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{r.query ?? r.question ?? "Untitled run"}</div>
                    <div className="small muted">{r.mode ?? ""} · {r.created_at ? fmtDate(r.created_at) : ""}</div>
                  </div>
                  <span className={`badge ${r.status === "succeeded" ? "ok" : r.status === "failed" ? "danger" : RUNNING.has(r.status ?? "") ? "accent" : ""}`}>{r.status ?? "unknown"}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
