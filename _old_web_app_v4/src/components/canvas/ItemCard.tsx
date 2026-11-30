import { Link2, Pencil, Trash2 } from "lucide-react";
import type { CanvasItem } from "../../lib/sydneyApi";
import { fmtDate } from "../../ui";
import { statusBadgeClass, typeMeta } from "./meta";

export function ItemCard({
  item,
  onEdit,
  onDelete,
  onLinkEvidence,
  busy,
}: {
  item: CanvasItem;
  onEdit: (item: CanvasItem) => void;
  onDelete: (item: CanvasItem) => void;
  onLinkEvidence: (item: CanvasItem) => void;
  busy?: boolean;
}) {
  const meta = typeMeta(item.type);
  const evidenceCount = item.evidence_ids?.length ?? 0;
  const statusClass = statusBadgeClass(item.status);
  const stamp = item.updated_at ?? item.created_at;

  return (
    <article className="card stack" style={{ gap: "var(--space-2)" }}>
      <div className="row" style={{ alignItems: "flex-start", gap: "var(--space-2)" }}>
        <span className={`badge${meta.badge ? ` ${meta.badge}` : ""}`}>{meta.label}</span>
        {item.status && (
          <span className={`badge${statusClass ? ` ${statusClass}` : ""}`}>{item.status}</span>
        )}
        <span className="xs faint" style={{ marginLeft: "auto" }}>
          {stamp ? fmtDate(stamp) : ""}
        </span>
      </div>
      <p className="small" style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {item.text}
      </p>
      {item.type === "claim" && (
        <div className="row" style={{ gap: "var(--space-2)" }}>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => onLinkEvidence(item)}
            disabled={busy}
          >
            <Link2 size={13} />
            {evidenceCount ? `Evidence (${evidenceCount})` : "Link evidence"}
          </button>
        </div>
      )}
      <div className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
        <button
          type="button"
          className="btn ghost icon sm"
          aria-label={`Edit ${meta.label.toLowerCase()}`}
          onClick={() => onEdit(item)}
          disabled={busy}
        >
          <Pencil size={13} />
        </button>
        <button
          type="button"
          className="btn ghost icon sm danger"
          aria-label={`Delete ${meta.label.toLowerCase()}`}
          onClick={() => onDelete(item)}
          disabled={busy}
        >
          <Trash2 size={13} />
        </button>
      </div>
    </article>
  );
}
