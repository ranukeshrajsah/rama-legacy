import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Doc } from "../../api";
import { Dialog, ErrorBox, SkeletonRows, fmtBytes, fmtDate } from "../../ui";

// GET /api/knowledge/documents/{id} returns the document row plus, when the
// durable ingest job runtime is enabled, `ingestion` (job status) and `job`
// (with stage/progress/attempts) — the stage detail for processing docs.
interface DocJob {
  job_id?: string;
  status?: string;
  stage?: string | null;
  progress?: number | null;
  attempts?: number;
  max_attempts?: number;
}
interface DocDetail extends Omit<Doc, "kind"> {
  kind?: string;
  sha256?: string;
  sections?: number;
  created_by?: string | null;
  ingestion?: string;
  job?: DocJob | null;
}

// GET /api/knowledge/documents/{id}/preview — text excerpt (≤20KB) plus
// metadata; `source` is "parsed" (sydney parsed.json) or "chunks".
interface DocPreview {
  document_id: string;
  name: string;
  kind?: string | null;
  status?: string;
  source: "parsed" | "chunks";
  text: string;
  chars: number;
  truncated: boolean;
  pages?: number | null;
  chunks?: number;
}

function Details({ documentId }: { documentId: string }) {
  const q = useQuery({
    queryKey: ["doc-detail", documentId],
    queryFn: () => api<DocDetail>(`/api/knowledge/documents/${documentId}`),
    // keep polling while the document is still processing so stage updates live
    refetchInterval: (query) => {
      const d = query.state.data;
      return d && d.status === "processing" ? 2000 : false;
    },
  });
  const d = q.data;
  const job = d?.job ?? null;

  if (q.isLoading) return <SkeletonRows n={4} />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!d) return null;
  return (
    <dl className="stack" style={{ margin: 0, gap: "var(--space-2)" }}>
      <div className="row between"><dt className="xs muted">Status</dt><dd style={{ margin: 0 }}>{d.status}</dd></div>
      {d.ingestion && <div className="row between"><dt className="xs muted">Ingestion job</dt><dd style={{ margin: 0 }}>{d.ingestion}</dd></div>}
      {job?.stage && <div className="row between"><dt className="xs muted">Stage</dt><dd style={{ margin: 0 }}>{job.stage}{job.progress != null ? ` · ${Math.round(job.progress * 100)}%` : ""}</dd></div>}
      {job && (job.attempts ?? 0) > 0 && <div className="row between"><dt className="xs muted">Attempts</dt><dd style={{ margin: 0 }}>{job.attempts}/{job.max_attempts ?? "?"}</dd></div>}
      <div className="row between"><dt className="xs muted">Kind</dt><dd style={{ margin: 0 }}>{d.kind ?? "—"}</dd></div>
      <div className="row between"><dt className="xs muted">Size</dt><dd style={{ margin: 0 }}>{fmtBytes(d.bytes)}</dd></div>
      <div className="row between"><dt className="xs muted">Passages</dt><dd style={{ margin: 0 }}>{d.chunks ?? "—"}</dd></div>
      <div className="row between"><dt className="xs muted">Sections</dt><dd style={{ margin: 0 }}>{d.sections ?? "—"}</dd></div>
      <div className="row between"><dt className="xs muted">Added</dt><dd style={{ margin: 0 }}>{fmtDate(d.created_at)}</dd></div>
      {d.sha256 && <div className="row between"><dt className="xs muted">SHA-256</dt><dd className="xs" style={{ margin: 0, fontFamily: "monospace" }}>{d.sha256.slice(0, 16)}…</dd></div>}
      {d.error && <div className="stack" style={{ gap: 4 }}><span className="xs muted">Error</span><span className="xs" style={{ color: "var(--danger)", whiteSpace: "pre-wrap" }}>{d.error}</span></div>}
    </dl>
  );
}

function Preview({ documentId }: { documentId: string }) {
  const q = useQuery({
    queryKey: ["doc-preview", documentId],
    queryFn: () => api<DocPreview>(`/api/knowledge/documents/${documentId}/preview`),
    staleTime: 30_000,
  });
  if (q.isLoading) return <SkeletonRows n={6} />;
  if (q.error) return <ErrorBox error={q.error} />;
  const p = q.data;
  if (!p) return null;
  if (!p.text.trim()) {
    return <div className="small muted">No extractable text is stored for this document yet.</div>;
  }
  return (
    <div className="stack" style={{ gap: "var(--space-2)", minHeight: 0 }}>
      <div className="row between">
        <span className="xs muted">
          {p.chars.toLocaleString()} chars{p.pages ? ` · ${p.pages} page${p.pages === 1 ? "" : "s"}` : ""}
          {p.chunks ? ` · ${p.chunks} passage${p.chunks === 1 ? "" : "s"}` : ""}
          {p.source === "parsed" ? " · full text" : ""}
        </span>
        {p.truncated && <span className="xs muted">excerpt — first ~20 KB</span>}
      </div>
      <pre className="xs" style={{
        margin: 0, padding: "var(--space-3)", maxHeight: "50vh", overflow: "auto",
        whiteSpace: "pre-wrap", wordBreak: "break-word",
        background: "var(--bg-subtle, rgba(127,127,127,0.06))",
        borderRadius: "var(--radius-sm, 6px)", fontFamily: "inherit",
      }}>{p.text}</pre>
    </div>
  );
}

export function DocDetailDialog({ documentId, name, onClose }: { documentId: string; name: string; onClose: () => void }) {
  const [tab, setTab] = useState<"details" | "preview">("details");

  return (
    <Dialog title={name} onClose={onClose} wide>
      <div className="row" role="tablist" aria-label="Document view" style={{ gap: 4, marginBottom: "var(--space-3)" }}>
        <button type="button" role="tab" aria-selected={tab === "details"}
          className={`btn sm${tab === "details" ? " primary" : " ghost"}`} onClick={() => setTab("details")}>
          Details
        </button>
        <button type="button" role="tab" aria-selected={tab === "preview"}
          className={`btn sm${tab === "preview" ? " primary" : " ghost"}`} onClick={() => setTab("preview")}>
          Preview
        </button>
      </div>
      {tab === "details" ? <Details documentId={documentId} /> : <Preview documentId={documentId} />}
    </Dialog>
  );
}
