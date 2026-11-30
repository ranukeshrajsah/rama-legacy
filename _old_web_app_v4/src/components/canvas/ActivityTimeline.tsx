import { useQuery } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { sydneyApi } from "../../lib/sydneyApi";
import { Empty, ErrorBox, SkeletonRows, fmtDate } from "../../ui";

export function ActivityTimeline({ projectId }: { projectId: string }) {
  const q = useQuery({
    queryKey: ["project-activity", projectId],
    queryFn: async () =>
      (await sydneyApi.getProjectActivity(projectId)).events ?? [],
    retry: 1,
  });

  if (q.isLoading) return <SkeletonRows n={4} />;
  if (q.error) {
    return (
      <div className="stack" style={{ maxWidth: 560 }}>
        <ErrorBox error={q.error} />
        <div>
          <button className="btn sm" onClick={() => q.refetch()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!q.data?.length) {
    return (
      <Empty icon={<Activity size={24} />} title="No activity yet">
        Actions on this project's canvas, documents and chats will appear here.
      </Empty>
    );
  }

  return (
    <ol className="stack" style={{ gap: "var(--space-2)", listStyle: "none", margin: 0, padding: 0 }}>
      {q.data.map((ev, i) => (
        <li key={i} className="card row between" style={{ gap: "var(--space-3)" }}>
          <div style={{ minWidth: 0 }}>
            <div className="small" style={{ overflowWrap: "anywhere" }}>
              {ev.action && <b>{ev.action}</b>}
              {ev.actor && <span className="muted"> by {ev.actor}</span>}
              {ev.detail && <span className="muted"> — {ev.detail}</span>}
            </div>
          </div>
          <span className="xs faint" style={{ flexShrink: 0 }}>
            {ev.ts ? fmtDate(ev.ts) : ""}
          </span>
        </li>
      ))}
    </ol>
  );
}
