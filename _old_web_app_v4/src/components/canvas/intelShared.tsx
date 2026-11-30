import { useQuery } from "@tanstack/react-query";
import { sydneyApi, type ProjectDocument } from "../../lib/sydneyApi";
import { ErrorBox } from "../../ui";

/** Shared project-documents query — same key as EvidenceDialog so the cache is reused. */
export function useProjectDocuments(projectId: string) {
  return useQuery({
    queryKey: ["project-documents", projectId],
    queryFn: async () =>
      (await sydneyApi.listDocuments(projectId)).documents ?? [],
    retry: 1,
  });
}

export function docLabel(d: ProjectDocument): string {
  return d.title || d.filename || d.document_id;
}

/** Resolve a document_id to a display name; falls back to the raw id. */
export function docName(
  docs: ProjectDocument[] | undefined,
  id?: string | null,
): string {
  if (!id) return "—";
  const d = docs?.find((x) => x.document_id === id);
  return d ? docLabel(d) : id;
}

/**
 * Multi-select of project documents rendered as toggle chips.
 * An empty selection means "all documents" on the backend.
 */
export function DocPicker({
  docs,
  selected,
  onToggle,
  disabled,
  error,
}: {
  docs: ProjectDocument[];
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  disabled?: boolean;
  error?: unknown;
}) {
  if (error) return <ErrorBox error={error} />;
  if (!docs.length) {
    return (
      <p className="xs muted" style={{ margin: 0 }}>
        No documents in this project yet — upload and index documents first.
      </p>
    );
  }
  return (
    <div
      className="row"
      style={{
        maxHeight: "6.5rem",
        overflowY: "auto",
        gap: 6,
        padding: "2px",
      }}
      role="group"
      aria-label="Documents to analyse"
    >
      {docs.map((d) => {
        const on = selected.has(d.document_id);
        return (
          <button
            key={d.document_id}
            type="button"
            className={`chip${on ? " active" : ""}`}
            aria-pressed={on}
            disabled={disabled}
            title={d.filename}
            onClick={() => onToggle(d.document_id)}
            style={{
              maxWidth: "14rem",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              display: "inline-block",
            }}
          >
            {docLabel(d)}
          </button>
        );
      })}
    </div>
  );
}

/** Small helper: selected ids → request payload field (omitted when empty = all docs). */
export function idsPayload(selected: ReadonlySet<string>): {
  document_ids?: string[];
} {
  return selected.size ? { document_ids: [...selected] } : {};
}

export function skippedNote(skipped?: string[]): string | null {
  if (!skipped?.length) return null;
  return `${skipped.length} document${skipped.length === 1 ? "" : "s"} skipped (not parsed or not in this project).`;
}
