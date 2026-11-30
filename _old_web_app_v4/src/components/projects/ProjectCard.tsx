import { Link } from "react-router-dom";
import { Archive, Users } from "lucide-react";
import type { Project } from "../../lib/sydneyApi";
import { fmtDate } from "../../ui";

export function ProjectSharedBadge({ project, orgName }: { project: Project; orgName?: string | null }) {
  if (project.visibility !== "org") return null;
  return (
    <span className="badge" title={orgName ? `Shared with ${orgName}` : "Shared with your organization"}>
      <Users size={11} />
      Shared{orgName ? ` · ${orgName}` : ""}
    </span>
  );
}

export function ProjectCard({
  project: p,
  orgName,
  onArchive,
}: {
  project: Project;
  orgName?: string | null;
  onArchive: (archived: boolean) => void;
}) {
  return (
    <div className="card stack" style={{ gap: "var(--space-2)", opacity: p.archived ? 0.7 : 1 }}>
      <div className="row between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <Link to={`/projects/${p.project_id}`} style={{ color: "var(--text)", textDecoration: "none", minWidth: 0 }}>
          <b className="truncate" style={{ display: "block" }}>{p.title}</b>
        </Link>
        <span className="row" style={{ gap: "var(--space-1)", flexWrap: "nowrap" }}>
          {p.archived && <span className="badge">Archived</span>}
          <ProjectSharedBadge project={p} orgName={orgName} />
        </span>
      </div>
      {p.description && <p className="small muted" style={{ margin: 0 }}>{p.description}</p>}
      <div className="xs muted tnum">{p.document_count ?? 0} documents · {p.chat_count ?? 0} chats</div>
      <div className="row between">
        <span className="xs faint">{p.updated_at ? `Updated ${fmtDate(p.updated_at)}` : ""}</span>
        <button className="btn ghost sm" onClick={() => onArchive(!p.archived)}>
          <Archive size={14} />{p.archived ? "Restore" : "Archive"}
        </button>
      </div>
    </div>
  );
}
