// V4 Knowledge Graph — workspace-scoped graph explorer.
// Renders nodes/edges in a lightweight custom SVG force layout (no heavy dep):
// pairwise repulsion + edge springs + centering, computed once per dataset.
// Gated by /api/v4/health; the /api/v4/graph surface may not exist yet.

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Network, Search } from "lucide-react";
import { isV4Unavailable, useV4Health, v4Api, type V4GraphEdge, type V4GraphNode } from "../lib/v4Api";
import { sydneyApi } from "../lib/sydneyApi";
import { Empty, ErrorBox, SkeletonRows } from "../ui";

// ---------------------------------------------------------------------------
// Force layout (Fruchterman-Reingold-ish, single batch, deterministic-ish)
// ---------------------------------------------------------------------------

interface Placed { node: V4GraphNode; x: number; y: number; vx: number; vy: number; r: number }

function nodeType(n: V4GraphNode): string {
  return (n.type ?? n.node_type ?? n.kind ?? "node").toLowerCase();
}

function nodeLabel(n: V4GraphNode): string {
  return n.label ?? n.name ?? n.id;
}

const TYPE_COLORS = ["#a4462b", "#3f6d3a", "#8a5a12", "#4a6fa5", "#7a4a8a", "#2e7d7b", "#a33", "#555"];
function typeColor(t: string): string {
  let h = 0;
  for (const c of t) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TYPE_COLORS[h % TYPE_COLORS.length];
}

function layoutGraph(nodes: V4GraphNode[], edges: V4GraphEdge[], width = 900, height = 560): Placed[] {
  const placed: Placed[] = nodes.map((node, i) => {
    const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2;
    const rad = 120 + (i % 7) * 22;
    return {
      node,
      x: width / 2 + Math.cos(angle) * rad + ((i * 37) % 60) - 30,
      y: height / 2 + Math.sin(angle) * rad + ((i * 53) % 60) - 30,
      vx: 0, vy: 0,
      r: 6 + Math.min(10, (nodeLabel(node).length % 8)),
    };
  });
  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const links = edges
    .map((e) => ({ e, a: byId.get(e.source), b: byId.get(e.target) }))
    .filter((l): l is { e: V4GraphEdge; a: Placed; b: Placed } => !!l.a && !!l.b);
  const k = Math.sqrt((width * height) / Math.max(1, placed.length)); // ideal spacing
  const iterations = Math.min(300, 60 + placed.length);
  for (let it = 0; it < iterations; it++) {
    const temp = Math.max(0.5, 8 * (1 - it / iterations));
    // repulsion
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        let dx = a.x - b.x, dy = a.y - b.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1) { dx = (i - j) * 0.1 + 0.1; dy = 0.1; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2);
        const f = (k * k) / d;
        const fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
      }
    }
    // springs
    for (const { a, b } of links) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.max(1, Math.sqrt(dx * dx + dy * dy));
      const f = (d * d) / k * 0.04;
      const fx = (dx / d) * f, fy = (dy / d) * f;
      a.vx += fx; a.vy += fy; b.vx -= fx; b.vy -= fy;
    }
    // gravity to center + integrate with cooling
    for (const p of placed) {
      p.vx += (width / 2 - p.x) * 0.012;
      p.vy += (height / 2 - p.y) * 0.012;
      p.x += Math.max(-temp, Math.min(temp, p.vx));
      p.y += Math.max(-temp, Math.min(temp, p.vy));
      p.vx *= 0.6; p.vy *= 0.6;
      p.x = Math.max(20, Math.min(width - 20, p.x));
      p.y = Math.max(20, Math.min(height - 20, p.y));
    }
  }
  return placed;
}

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

function NodeDetail({ node, edges, onClose }: { node: V4GraphNode; edges: V4GraphEdge[]; onClose: () => void }) {
  const label = nodeLabel(node);
  const type = nodeType(node);
  const props = Object.entries(node.properties ?? node)
    .filter(([k, v]) => !["id", "label", "name", "type", "node_type", "kind", "workspace_id", "properties"].includes(k) && v != null && typeof v !== "object")
    .slice(0, 20);
  const connected = edges.filter((e) => e.source === node.id || e.target === node.id);
  return (
    <div className="card">
      <div className="row between">
        <div className="row" style={{ gap: 8 }}>
          <span style={{ width: 10, height: 10, borderRadius: "50%", background: typeColor(type), display: "inline-block" }} />
          <b>{label}</b>
          <span className="badge">{type}</span>
        </div>
        <button className="btn ghost sm" onClick={onClose}>Close</button>
      </div>
      <div className="small muted" style={{ marginTop: 4 }}><code>{node.id}</code>{node.workspace_id ? ` · workspace ${node.workspace_id}` : ""}</div>
      {props.length > 0 && (
        <dl style={{ margin: "10px 0 0", display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 12px" }}>
          {props.map(([k, v]) => (
            <div key={k} style={{ display: "contents" }}>
              <dt className="small muted">{k}</dt>
              <dd className="small" style={{ margin: 0, overflowWrap: "anywhere" }}>{String(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      <h3 className="card-title" style={{ marginTop: 14 }}>Connections ({connected.length})</h3>
      {connected.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No edges.</p> : (
        <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
          {connected.slice(0, 25).map((e, i) => {
            const other = e.source === node.id ? e.target : e.source;
            return <li key={e.id ?? i} className="small">{e.label ?? e.type ?? e.edge_type ?? "related"} → <code>{other}</code></li>;
          })}
        </ul>
      )}
    </div>
  );
}

export default function KnowledgeGraph() {
  const health = useV4Health();
  const [workspaceId, setWorkspaceId] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<V4GraphNode | null>(null);

  const projectsQ = useQuery({
    queryKey: ["v4-graph-projects"],
    queryFn: async () => (await sydneyApi.listProjects(false)).projects ?? [],
    enabled: health.available,
    retry: false,
  });

  const graphQ = useQuery({
    queryKey: ["v4-graph", workspaceId, typeFilter, query],
    queryFn: () => v4Api.queryGraph({
      workspace_id: workspaceId || undefined,
      type: typeFilter || undefined,
      q: query.trim() || undefined,
      limit: 300,
    }),
    enabled: health.available,
    retry: false,
  });

  const rawNodes = useMemo(() => graphQ.data?.nodes ?? [], [graphQ.data]);
  const rawEdges = useMemo(() => graphQ.data?.edges ?? graphQ.data?.links ?? [], [graphQ.data]);

  const types = useMemo(() => {
    const set = new Set(rawNodes.map(nodeType));
    return [...set].sort();
  }, [rawNodes]);

  const visibleNodes = useMemo(
    () => (typeFilter ? rawNodes.filter((n) => nodeType(n) === typeFilter) : rawNodes),
    [rawNodes, typeFilter],
  );
  const visibleIds = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);
  const visibleEdges = useMemo(
    () => rawEdges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target)),
    [rawEdges, visibleIds],
  );

  const placed = useMemo(
    () => layoutGraph(visibleNodes, visibleEdges),
    [visibleNodes, visibleEdges],
  );
  const pos = useMemo(() => new Map(placed.map((p) => [p.node.id, p])), [placed]);

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Knowledge graph</h1></div>
        <Empty title="V4 graph unavailable" icon={<Network size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const unavailable = isV4Unavailable(graphQ.error);
  const projects = projectsQ.data ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Knowledge graph</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Entities and relationships extracted across your workspaces.</p>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label className="field" style={{ minWidth: 200 }}>
            <span>Workspace</span>
            <select className="select" value={workspaceId} onChange={(e) => { setWorkspaceId(e.target.value); setSelected(null); }}>
              <option value="">All workspaces</option>
              {projects.map((p) => <option key={p.project_id} value={p.project_id}>{p.title}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: 1, minWidth: 200 }}>
            <span>Filter nodes</span>
            <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button type="button" className={`btn sm ${typeFilter === "" ? "primary" : "ghost"}`} onClick={() => setTypeFilter("")}>All</button>
              {types.map((t) => (
                <button key={t} type="button" className={`btn sm ${typeFilter === t ? "primary" : "ghost"}`} onClick={() => setTypeFilter(t)}>{t}</button>
              ))}
            </span>
          </label>
          <label className="field" style={{ minWidth: 180 }}>
            <span>Search</span>
            <span className="row" style={{ gap: 6 }}>
              <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="node label…" />
              <Search size={15} className="muted" />
            </span>
          </label>
        </div>
      </div>

      {graphQ.isLoading ? <SkeletonRows n={6} /> : unavailable ? (
        <Empty title="Graph endpoint unavailable" icon={<Network size={28} />}>
          The /api/v4/graph surface is not mounted on this server.
        </Empty>
      ) : (
        <>
          <ErrorBox error={graphQ.error} />
          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            {visibleNodes.length === 0 ? (
              <div style={{ padding: 32 }}><Empty title="No graph data" icon={<Network size={28} />}>No nodes match the current filters.</Empty></div>
            ) : (
              <svg viewBox={`0 0 900 560`} style={{ width: "100%", height: "auto", display: "block", background: "var(--surface-sunk, #efe9de)" }} role="img" aria-label="Knowledge graph">
                {visibleEdges.map((e, i) => {
                  const a = pos.get(e.source), b = pos.get(e.target);
                  if (!a || !b) return null;
                  return <line key={e.id ?? i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--border-strong, #cbbfad)" strokeWidth={Math.min(3, 0.5 + (e.weight ?? 1) * 0.3)} opacity={0.7} />;
                })}
                {placed.map((p) => {
                  const t = nodeType(p.node);
                  const label = nodeLabel(p.node);
                  const isSel = selected?.id === p.node.id;
                  return (
                    <g key={p.node.id} onClick={() => setSelected(p.node)} style={{ cursor: "pointer" }}>
                      <circle cx={p.x} cy={p.y} r={p.r + (isSel ? 5 : 0)} fill={typeColor(t)} stroke={isSel ? "var(--accent, #a4462b)" : "#fff"} strokeWidth={isSel ? 3 : 1.5}>
                        <title>{label} ({t})</title>
                      </circle>
                      <text x={p.x} y={p.y + p.r + 12} textAnchor="middle" fontSize={10} fill="var(--text, #221d16)" style={{ pointerEvents: "none" }}>
                        {label.length > 22 ? label.slice(0, 21) + "…" : label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
            <div className="row between" style={{ padding: "8px 14px", borderTop: "1px solid var(--border)", flexWrap: "wrap", gap: 8 }}>
              <span className="xs muted">{visibleNodes.length} nodes · {visibleEdges.length} edges</span>
              <span className="row" style={{ gap: 10, flexWrap: "wrap" }}>
                {types.map((t) => (
                  <span key={t} className="row" style={{ gap: 4 }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: typeColor(t), display: "inline-block" }} />
                    <span className="xs muted">{t}</span>
                  </span>
                ))}
              </span>
            </div>
          </div>

          <div className="grid grid-2">
            {selected ? (
              <NodeDetail node={selected} edges={visibleEdges} onClose={() => setSelected(null)} />
            ) : (
              <div className="card"><p className="small muted" style={{ margin: 0 }}>Click a node to inspect it.</p></div>
            )}
            <div className="card">
              <h2 className="card-title">Nodes ({visibleNodes.length})</h2>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Node</th><th>Type</th></tr></thead>
                  <tbody>
                    {visibleNodes.slice(0, 100).map((n) => (
                      <tr key={n.id} onClick={() => setSelected(n)} style={{ cursor: "pointer" }}>
                        <td className="small">{nodeLabel(n)}</td>
                        <td><span className="badge">{nodeType(n)}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {visibleNodes.length > 100 && <p className="xs muted" style={{ marginTop: 6 }}>Showing first 100 of {visibleNodes.length}.</p>}
            </div>
          </div>

          {rawEdges.length > 0 && (
            <div className="card">
              <h2 className="card-title">Edges ({visibleEdges.length})</h2>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Source</th><th>Relation</th><th>Target</th></tr></thead>
                  <tbody>
                    {visibleEdges.slice(0, 100).map((e, i) => (
                      <tr key={e.id ?? i}>
                        <td className="small"><code>{e.source}</code></td>
                        <td className="small">{e.label ?? e.type ?? e.edge_type ?? "—"}</td>
                        <td className="small"><code>{e.target}</code></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
