import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { sydneyApi, SydneyApiError, type CanvasActivityEvent } from "../../lib/sydneyApi";
import { Empty, ErrorBox, SkeletonRows, fmtDate, relTime } from "../../ui";

function rel(ts?: string): string {
  if (!ts) return "";
  const ms = Date.parse(ts);
  if (Number.isNaN(ms)) return fmtDate(ts);
  return relTime(ms);
}

function actionBadge(action?: string) {
  const a = (action ?? "event").toLowerCase();
  if (/fail|error|delete/.test(a)) return <span className="badge danger">{action}</span>;
  if (/creat|add|link|upload|index|summar/.test(a)) return <span className="badge ok">{action}</span>;
  if (/archiv|update|rename|edit/.test(a)) return <span className="badge warn">{action}</span>;
  return <span className="badge accent">{action ?? "event"}</span>;
}

export default function ActivityTab({ projectId, onMissing }: { projectId: string; onMissing?: () => void }) {
  const q = useQuery({
    queryKey: ["project-activity", projectId],
    queryFn: () => sydneyApi.getProjectActivity(projectId),
    retry: false,
    staleTime: 30000,
  });

  // Endpoint may not exist yet (404) — tell the parent to hide the tab.
  const missing = q.error instanceof SydneyApiError && q.error.status === 404;
  useEffect(() => {
    if (missing) onMissing?.();
  }, [missing, onMissing]);

  if (q.isLoading) return <SkeletonRows n={4} />;
  if (missing) return null;
  if (q.error) return <ErrorBox error={q.error} />;

  const events = (q.data?.events ?? []) as CanvasActivityEvent[];
  if (!events.length) {
    return <Empty icon={<History size={24} />} title="No activity yet">Actions on this project will appear here.</Empty>;
  }

  return (
    <div className="stack" style={{ gap: "var(--space-2)" }}>
      {events.map((e, i) => (
        <div key={i} className="card row" style={{ flexWrap: "nowrap", gap: "var(--space-3)", alignItems: "flex-start" }}>
          <span style={{ flexShrink: 0, paddingTop: 2 }}>{actionBadge(e.action)}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ overflowWrap: "anywhere" }}>{e.detail || e.action || "Activity"}</div>
            {e.actor && <div className="xs faint">{e.actor}</div>}
          </div>
          <span className="xs faint" style={{ flexShrink: 0, paddingTop: 2 }} title={e.ts ? fmtDate(e.ts) : undefined}>
            {rel(e.ts)}
          </span>
        </div>
      ))}
    </div>
  );
}
