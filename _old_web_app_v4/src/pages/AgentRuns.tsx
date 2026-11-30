// V4 Agent Runs — agent manifests + recent run list.
// Gated by /api/v4/health (see App.tsx V4Route). Read-only v1: lists what the
// backend exposes; run creation/cancel arrive with the /api/v4 routers.

import { useQuery } from "@tanstack/react-query";
import { Bot, Play } from "lucide-react";
import { api } from "../api";
import { isV4Unavailable, useV4Health } from "../lib/v4Api";
import { Empty, ErrorBox, SkeletonRows, fmtDate } from "../ui";

type AgentManifest = {
  agent_id?: string;
  id?: string;
  name?: string;
  version?: string;
  purpose?: string;
  autonomy_level?: string;
  status?: string;
  [k: string]: unknown;
};

type AgentRun = {
  run_id?: string;
  id?: string;
  agent_id?: string;
  status?: string;
  started_at?: string;
  created_at?: string;
  finished_at?: string;
  error?: string | null;
  [k: string]: unknown;
};

function listOf<T>(p: unknown, keys: string[]): T[] {
  if (Array.isArray(p)) return p as T[];
  if (p && typeof p === "object") {
    const o = p as Record<string, unknown>;
    for (const k of keys) if (Array.isArray(o[k])) return o[k] as T[];
  }
  return [];
}

function ManifestCard({ m }: { m: AgentManifest }) {
  return (
    <div className="card" style={{ padding: "12px 16px" }}>
      <div className="row between">
        <div className="row" style={{ gap: 8 }}>
          <Bot size={15} />
          <b>{m.name ?? m.agent_id ?? m.id ?? "agent"}</b>
          {m.version && <span className="badge">v{m.version}</span>}
          {m.autonomy_level && <span className="badge">{m.autonomy_level}</span>}
        </div>
        {m.status && <span className="badge">{m.status}</span>}
      </div>
      {m.purpose && <p className="small muted" style={{ margin: "6px 0 0" }}>{m.purpose}</p>}
    </div>
  );
}

export default function AgentRuns() {
  const health = useV4Health();
  const manifestsQ = useQuery({
    queryKey: ["v4-agent-manifests"],
    queryFn: () => api<unknown>("/api/v4/agents").then((p) => listOf<AgentManifest>(p, ["manifests", "agents", "items"])),
    enabled: health.available,
    retry: false,
  });
  const runsQ = useQuery({
    queryKey: ["v4-agent-runs"],
    queryFn: () => api<unknown>("/api/v4/repro/records?kind=agent_run&limit=100").then((p) => listOf<AgentRun>(p, ["runs", "items", "agent_runs"])),
    enabled: health.available,
    retry: false,
  });

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Agent runs</h1></div>
        <Empty title="V4 agents unavailable" icon={<Bot size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const manifests = manifestsQ.data ?? [];
  const runs = runsQ.data ?? [];
  const unavailable = isV4Unavailable(manifestsQ.error) || isV4Unavailable(runsQ.error);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Agent runs</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Registered agent manifests and recent execution runs.</p>
        </div>
      </div>

      {unavailable ? (
        <Empty title="Agent endpoints unavailable" icon={<Bot size={28} />}>
          The /api/v4 agents surface is not mounted yet.
        </Empty>
      ) : (
        <>
          <div className="card">
            <h2 className="card-title"><Bot size={15} style={{ verticalAlign: -2 }} /> Manifests ({manifests.length})</h2>
            {manifestsQ.isLoading ? <SkeletonRows n={3} /> : manifests.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No agent manifests registered.</p>
            ) : (
              <div className="stack" style={{ gap: 8 }}>{manifests.map((m, i) => <ManifestCard key={m.agent_id ?? m.id ?? i} m={m} />)}</div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title"><Play size={15} style={{ verticalAlign: -2 }} /> Recent runs ({runs.length})</h2>
            {runsQ.isLoading ? <SkeletonRows n={4} /> : (
              <>
                <ErrorBox error={runsQ.error} />
                {runs.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>No agent runs recorded yet.</p>
                ) : (
                  <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr><th>Run</th><th>Agent</th><th>Status</th><th>Started</th><th>Finished</th></tr>
                    </thead>
                    <tbody>
                      {runs.map((r, i) => (
                        <tr key={r.run_id ?? r.id ?? i}>
                          <td><code className="small">{(r.run_id ?? r.id ?? "—").slice(0, 8)}</code></td>
                          <td className="small">{r.agent_id ?? "—"}</td>
                          <td><span className={`badge ${r.status === "completed" || r.status === "done" ? "ok" : r.status === "failed" ? "danger" : ""}`}>{r.status ?? "unknown"}</span></td>
                          <td className="small muted">{r.started_at ?? r.created_at ? fmtDate((r.started_at ?? r.created_at) as string) : "—"}</td>
                          <td className="small muted">{r.finished_at ? fmtDate(r.finished_at) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
