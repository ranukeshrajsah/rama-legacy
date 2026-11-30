import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { api } from "../../api";
import { ErrorBox, SkeletonRows } from "../../ui";

interface Usage {
  tokens: { prompt: number; completion: number; total: number };
  requests: { count: number; errors: number | null; avg_ms: number | null };
  period_days: number;
}

const fmtInt = (n: number) => n.toLocaleString();

function StatRow({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="row between small" style={{ borderTop: "1px solid var(--border)", paddingTop: "var(--space-2)", flexWrap: "nowrap" }}>
      <span className="muted">{label}{hint ? <span className="faint"> · {hint}</span> : null}</span>
      <span className="tnum"><b>{value}</b></span>
    </div>
  );
}

export function UsageStats() {
  const q = useQuery({ queryKey: ["usage"], queryFn: () => api<Usage>("/api/account/usage") });
  const d = q.data;
  const empty = !!d && d.tokens.total === 0 && d.requests.count === 0;

  return (
    <>
      <div className="row between" style={{ flexWrap: "nowrap" }}>
        <span className="small muted">{d ? `Rolling ${d.period_days}-day window.` : "Rolling 30-day window."} Per-user request errors and latency aren't tracked, so only your token and request totals are shown.</span>
        <button className="btn ghost sm" onClick={() => q.refetch()} disabled={q.isFetching} aria-label="Refresh usage">
          <RefreshCw size={13} />Refresh
        </button>
      </div>
      {q.isLoading ? <SkeletonRows n={3} /> : q.error ? <ErrorBox error={q.error} /> : d ? (
        <>
          <StatRow label="Prompt tokens" value={fmtInt(d.tokens.prompt)} />
          <StatRow label="Completion tokens" value={fmtInt(d.tokens.completion)} />
          <StatRow label="Total tokens" value={fmtInt(d.tokens.total)} hint="prompt + completion" />
          <StatRow label="Requests" value={fmtInt(d.requests.count)} />
          {d.requests.errors != null && <StatRow label="Request errors" value={fmtInt(d.requests.errors)} />}
          {d.requests.avg_ms != null && <StatRow label="Average latency" value={`${Math.round(d.requests.avg_ms)} ms`} />}
          {empty && <p className="small muted" style={{ margin: 0 }}>No usage recorded yet in this period.</p>}
        </>
      ) : null}
    </>
  );
}
