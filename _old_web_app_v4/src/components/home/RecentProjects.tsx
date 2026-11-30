import { Link } from "react-router-dom";
import { FolderKanban } from "lucide-react";
import type { Project } from "../../lib/sydneyApi";
import { Empty, ErrorBox, Skeleton, fmtDate } from "../../ui";

function ts(p: Project): number {
  const raw = p.updated_at ?? p.created_at;
  if (raw == null) return 0;
  const n = typeof raw === "number" ? raw : Date.parse(String(raw));
  return Number.isNaN(n) ? 0 : n;
}

export function RecentProjects({
  projects,
  isLoading,
  error,
  onRetry,
}: {
  projects: Project[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  const recent = [...(projects ?? [])].sort((a, b) => ts(b) - ts(a)).slice(0, 5);

  return (
    <div className="card stack v4-panel">
      <h2 className="card-title"><FolderKanban size={16} />Recent projects</h2>
      {isLoading ? (
        <div className="stack">{[0, 1, 2].map((i) => <Skeleton key={i} h={40} />)}</div>
      ) : error ? (
        <div className="stack" style={{ gap: "var(--space-3)" }}>
          <ErrorBox error={error} />
          <div><button className="btn sm" onClick={onRetry}>Try again</button></div>
        </div>
      ) : !recent.length ? (
        <Empty icon={<FolderKanban size={24} />} title="No projects yet">
          Create a project to group related chats and documents — it will show up here.
        </Empty>
      ) : (
        <div className="stack" style={{ gap: "var(--space-1)" }}>
          {recent.map((p) => (
            <Link
              key={p.project_id}
              to={`/projects/${p.project_id}`}
              className="row between"
              style={{ padding: "var(--space-2) var(--space-3)", borderRadius: "var(--radius-md)", textDecoration: "none", color: "var(--text)", gap: "var(--space-3)" }}
            >
              <span style={{ minWidth: 0 }}>
                <b className="truncate" style={{ display: "block" }}>{p.title}</b>
                <span className="xs muted tnum">{p.document_count ?? 0} documents · {p.chat_count ?? 0} chats</span>
              </span>
              <span className="xs faint" style={{ whiteSpace: "nowrap" }}>{p.updated_at ? fmtDate(p.updated_at) : ""}</span>
            </Link>
          ))}
          <div style={{ marginTop: "var(--space-2)" }}>
            <Link to="/projects" className="btn ghost sm">View all projects</Link>
          </div>
        </div>
      )}
    </div>
  );
}
