// V4 Memory — scoped memory browser with approve/reject for pending items
// and an audit list of past decisions. Backed by /api/v4/memory*.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Check, History, X } from "lucide-react";
import { isV4Unavailable, useV4Health, v4Api, type V4MemoryDecision, type V4MemoryItem } from "../lib/v4Api";
import { Empty, ErrorBox, SkeletonRows, fmtDate, useToast } from "../ui";

const SCOPES = [
  { id: "personal", label: "Personal" },
  { id: "project", label: "Project" },
  { id: "org", label: "Organization" },
  { id: "session", label: "Session" },
] as const;

function memId(m: V4MemoryItem): string {
  return m.memory_id ?? m.id ?? "";
}

function memText(m: V4MemoryItem): string {
  return m.content ?? m.value ?? m.key ?? "";
}

function memScope(m: V4MemoryItem): string {
  return (m.scope ?? "personal").toLowerCase();
}

function isPending(m: V4MemoryItem): boolean {
  const s = ((m.status as string | undefined) ?? "").toLowerCase();
  return s === "pending" || s === "proposed" || s === "awaiting_approval";
}

function StatusBadge({ m }: { m: V4MemoryItem }) {
  const s = ((m.status as string | undefined) ?? (isPending(m) ? "pending" : "active")).toLowerCase();
  const cls = s === "approved" || s === "active" ? "ok" : s === "rejected" || s === "denied" ? "danger" : s === "pending" || s === "proposed" ? "warn" : "";
  return <span className={`badge ${cls}`}>{s.replace(/_/g, " ")}</span>;
}

function MemoryRow({ m, onDecide, busy }: { m: V4MemoryItem; onDecide: (id: string, d: "approved" | "rejected") => void; busy: boolean }) {
  const id = memId(m);
  return (
    <div className="row between" style={{ padding: "10px 4px", borderTop: "1px solid var(--border)", gap: 10 }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="small" style={{ fontWeight: 600 }}>{m.key ?? (memText(m).slice(0, 60) || id.slice(0, 8))}</div>
        {m.content && <div className="small muted" style={{ overflowWrap: "anywhere" }}>{m.content}</div>}
        {m.value && m.content !== m.value && <div className="small muted" style={{ overflowWrap: "anywhere" }}>{m.value}</div>}
        <div className="xs muted" style={{ marginTop: 2 }}>
          {m.kind ? `${m.kind} · ` : ""}{m.created_at ? fmtDate(m.created_at) : ""}{m.updated_at && m.updated_at !== m.created_at ? ` · updated ${fmtDate(m.updated_at)}` : ""}
        </div>
      </div>
      <div className="row" style={{ gap: 8, flex: "none" }}>
        <StatusBadge m={m} />
        {isPending(m) && (
          <>
            <button className="btn ghost sm" disabled={busy} title="Approve" onClick={() => onDecide(id, "approved")}><Check size={13} /></button>
            <button className="btn ghost sm" disabled={busy} title="Reject" onClick={() => onDecide(id, "rejected")}><X size={13} /></button>
          </>
        )}
      </div>
    </div>
  );
}

function DecisionRow({ d }: { d: V4MemoryDecision }) {
  const decision = (d.decision ?? d.status ?? "").toLowerCase();
  const cls = decision.includes("approv") ? "ok" : decision.includes("reject") || decision.includes("deny") ? "danger" : "";
  return (
    <div className="row between" style={{ padding: "8px 4px", borderTop: "1px solid var(--border)", gap: 10 }}>
      <div style={{ minWidth: 0 }}>
        <div className="small">{d.memory_id ? <code>{d.memory_id.slice(0, 12)}</code> : "—"}{d.actor ? ` · ${d.actor}` : ""}</div>
        {d.note && <div className="xs muted">{d.note}</div>}
      </div>
      <div className="row" style={{ gap: 8, flex: "none" }}>
        <span className={`badge ${cls}`}>{decision.replace(/_/g, " ") || "decision"}</span>
        {d.created_at && <span className="xs muted">{fmtDate(d.created_at)}</span>}
      </div>
    </div>
  );
}

export default function Memory() {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const [scope, setScope] = useState<string>("personal");

  const itemsQ = useQuery({
    queryKey: ["v4-memory", scope],
    queryFn: () => v4Api.listMemoryScoped(scope),
    enabled: health.available,
    retry: false,
  });
  // Fetch the full list once as well so items whose scope label is missing or
  // non-standard still appear under the closest tab.
  const allQ = useQuery({
    queryKey: ["v4-memory", "all"],
    queryFn: () => v4Api.listMemoryScoped(),
    enabled: health.available,
    retry: false,
  });
  const decisionsQ = useQuery({
    queryKey: ["v4-memory-decisions"],
    queryFn: () => v4Api.listMemoryDecisions({ limit: 100 }),
    enabled: health.available,
    retry: false,
  });

  const decide = useMutation({
    mutationFn: ({ id, d }: { id: string; d: "approved" | "rejected" }) => v4Api.decideMemory(id, d),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["v4-memory"] });
      qc.invalidateQueries({ queryKey: ["v4-memory-decisions"] });
      toast(`Memory ${v.d === "approved" ? "approved" : "rejected"}`, "info");
    },
    onError: (e) => toast(isV4Unavailable(e) ? "Memory decisions unavailable" : (e instanceof Error ? e.message : "Decision failed"), "error"),
  });

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Memory</h1></div>
        <Empty title="V4 memory unavailable" icon={<Brain size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const all = allQ.data ?? [];
  const scoped = itemsQ.data ?? [];
  // Prefer the scope-filtered query; fall back to client-side filtering of the
  // full list when the backend ignores the scope param.
  const items = scoped.length ? scoped : all.filter((m) => memScope(m) === scope);
  const pending = items.filter(isPending);
  const decisions = decisionsQ.data ?? [];
  const unavailable = isV4Unavailable(itemsQ.error) || isV4Unavailable(allQ.error);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Memory</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Scoped memories the system may use — approve or reject pending proposals.</p>
        </div>
      </div>

      {unavailable ? (
        <Empty title="Memory endpoints unavailable" icon={<Brain size={28} />}>
          The /api/v4/memory surface is not mounted on this server.
        </Empty>
      ) : (
        <>
          <div className="card">
            <div className="row" style={{ gap: 8, marginBottom: 8 }}>
              {SCOPES.map((s) => (
                <button key={s.id} type="button" className={`btn sm ${scope === s.id ? "primary" : "ghost"}`} onClick={() => setScope(s.id)}>{s.label}</button>
              ))}
              <span className="xs muted" style={{ marginLeft: "auto" }}>{pending.length} pending</span>
            </div>
            {itemsQ.isLoading || allQ.isLoading ? <SkeletonRows n={4} /> : items.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No {scope} memories.</p>
            ) : (
              items.map((m) => <MemoryRow key={memId(m) || m.key} m={m} busy={decide.isPending} onDecide={(id, d) => decide.mutate({ id, d })} />)
            )}
          </div>

          <div className="card">
            <h2 className="card-title"><History size={15} style={{ verticalAlign: -2 }} /> Decision records ({decisions.length})</h2>
            <ErrorBox error={decisionsQ.error} />
            {decisionsQ.isLoading ? <SkeletonRows n={3} /> : decisions.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No decisions recorded yet.</p>
            ) : (
              decisions.map((d, i) => <DecisionRow key={d.decision_id ?? d.id ?? i} d={d} />)
            )}
          </div>
        </>
      )}
    </div>
  );
}
