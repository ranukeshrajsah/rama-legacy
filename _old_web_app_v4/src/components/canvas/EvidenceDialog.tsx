import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { sydneyApi, type CanvasItem } from "../../lib/sydneyApi";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, useToast } from "../../ui";

export function EvidenceDialog({
  projectId,
  claim,
  onClose,
}: {
  projectId: string;
  claim: CanvasItem;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const [documentId, setDocumentId] = useState("");
  const [note, setNote] = useState("");

  const docs = useQuery({
    queryKey: ["project-documents", projectId],
    queryFn: async () => (await sydneyApi.listDocuments(projectId)).documents ?? [],
  });

  const link = useMutation({
    mutationFn: () =>
      sydneyApi.addClaimEvidence(projectId, claim.id, {
        ...(documentId ? { document_id: documentId } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["canvas", projectId] });
      toast("Evidence linked to claim");
      onClose();
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const canSubmit = Boolean(documentId || note.trim()) && !link.isPending;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (canSubmit) link.mutate();
  };

  return (
    <Dialog title="Link evidence to claim" onClose={onClose} wide>
      <form className="stack" onSubmit={submit}>
        <ErrorBox error={link.error} />
        <p className="small muted" style={{ margin: 0 }}>
          <b>Claim:</b> {claim.text}
        </p>
        <Field label="Project document" hint="Optional — pick a document from this project">
          {docs.isLoading ? (
            <SkeletonRows n={2} />
          ) : docs.error ? (
            <ErrorBox error={docs.error} />
          ) : !docs.data?.length ? (
            <Empty title="No documents in this project">Upload documents to the project first, or link a note instead.</Empty>
          ) : (
            <select
              className="select"
              value={documentId}
              onChange={(e) => setDocumentId(e.target.value)}
              aria-label="Choose a document"
            >
              <option value="">Choose a document…</option>
              {docs.data.map((d) => (
                <option key={d.document_id} value={d.document_id}>
                  {d.title || d.filename}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Note" hint="Optional — or describe the evidence in your own words">
          <textarea
            className="textarea"
            rows={3}
            maxLength={5000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
        </Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!canSubmit}>
            {link.isPending ? "Linking…" : "Link evidence"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
