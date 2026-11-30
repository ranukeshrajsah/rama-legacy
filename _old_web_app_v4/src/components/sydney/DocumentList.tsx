import React, { useState } from "react";
import type { ProjectDocument } from "../../lib/sydneyApi";
import {
  useIndexDocument,
  useSummarizeDocument,
  useTreatyAnalysis,
} from "../../hooks/useSydneyQueries";
import type { SummaryStyle } from "../../lib/sydneyApi";

type Props = {
  projectId: string;
  documents: ProjectDocument[];
};

export const DocumentList: React.FC<Props> = ({ projectId, documents }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [style, setStyle] = useState<SummaryStyle>("executive");
  const [maxWords, setMaxWords] = useState(500);
  const [result, setResult] = useState<string>("");
  const [error, setError] = useState<string>("");

  const indexDocument = useIndexDocument(projectId);
  const summarize = useSummarizeDocument();
  const treaty = useTreatyAnalysis();

  async function handleIndex(documentId: string) {
    setError("");
    setResult("");
    try {
      await indexDocument.mutateAsync(documentId);
      setResult("Document indexing started.");
    } catch {
      setError("Could not start indexing.");
    }
  }

  async function handleSummarize(documentId: string) {
    setError("");
    setResult("");
    try {
      const response = await summarize.mutateAsync({
        documentId,
        style,
        maxWords,
      });
      setResult(response.answer ?? response.content ?? "Summary completed.");
    } catch {
      setError("Could not generate summary.");
    }
  }

  async function handleTreaty(documentId: string) {
    setError("");
    setResult("");
    try {
      const response = await treaty.mutateAsync(documentId);
      setResult(
        response.answer ??
          response.content ??
          "Treaty analysis completed.",
      );
    } catch {
      setError("Could not generate treaty analysis.");
    }
  }

  if (!documents.length) {
    return (
      <div className="sydney-empty">
        <p>No documents yet.</p>
        <p className="sydney-muted">
          Upload a PDF, Markdown, text, DOCX, EPUB, CSV, JSON, or JSONL file to
          begin.
        </p>
      </div>
    );
  }

  return (
    <div className="sydney-document-list">
      <ul>
        {documents.map((document) => (
          <li key={document.document_id}>
            <div className="sydney-document-row">
              <div>
                <strong>{document.title || document.filename}</strong>
                <p className="sydney-muted">
                  {document.filename} · {document.status}
                  {document.page_count != null &&
                    ` · ${document.page_count} pages`}
                </p>
              </div>

              <div className="sydney-document-actions">
                <button
                  type="button"
                  onClick={() => setSelectedId(document.document_id)}
                >
                  Analyze
                </button>
                <button
                  type="button"
                  onClick={() => void handleIndex(document.document_id)}
                  disabled={indexDocument.isPending}
                >
                  Index
                </button>
              </div>
            </div>

            {selectedId === document.document_id && (
              <div className="sydney-document-analysis">
                <label htmlFor={`style-${document.document_id}`}>
                  Summary style
                </label>
                <select
                  id={`style-${document.document_id}`}
                  value={style}
                  onChange={(event) =>
                    setStyle(event.target.value as SummaryStyle)
                  }
                >
                  <option value="executive">Executive</option>
                  <option value="detailed">Detailed</option>
                  <option value="sectioned">Sectioned</option>
                  <option value="critical">Critical</option>
                </select>

                <label htmlFor={`words-${document.document_id}`}>
                  Maximum words
                </label>
                <input
                  id={`words-${document.document_id}`}
                  type="number"
                  min={50}
                  max={5000}
                  value={maxWords}
                  onChange={(event) =>
                    setMaxWords(Number(event.target.value) || 500)
                  }
                />

                <button
                  type="button"
                  onClick={() => void handleSummarize(document.document_id)}
                  disabled={summarize.isPending}
                >
                  {summarize.isPending ? "Summarizing…" : "Summarize"}
                </button>

                <button
                  type="button"
                  onClick={() => void handleTreaty(document.document_id)}
                  disabled={treaty.isPending}
                >
                  {treaty.isPending
                    ? "Analyzing…"
                    : "Treaty analysis"}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <div aria-live="polite">
        {error && <p className="sydney-status-danger">{error}</p>}
        {result && (
          <div className="sydney-panel">
            <strong>Result</strong>
            <p>{result}</p>
          </div>
        )}
      </div>
    </div>
  );
};

export default DocumentList;
