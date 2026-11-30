import React, { useRef, useState } from "react";
import { useUploadDocument } from "../../hooks/useSydneyQueries";
import { SydneyApiError } from "../../lib/sydneyApi";

const ACCEPTED =
  ".pdf,.md,.markdown,.txt,.docx,.epub,.csv,.json,.jsonl";

type Props = {
  projectId: string;
};

export const DocumentUploader: React.FC<Props> = ({ projectId }) => {
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const formRef = useRef<HTMLFormElement>(null);

  const upload = useUploadDocument(projectId);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = formRef.current;
    if (!form) return;

    const fileInput = form.elements.namedItem(
      "file",
    ) as HTMLInputElement | null;
    const file = fileInput?.files?.[0];

    if (!file) {
      setError("Choose a document to upload.");
      return;
    }

    setError("");
    setSuccess("");
    setProgress(0);

    try {
      await upload.mutateAsync({
        file,
        title: title.trim() || file.name,
        onProgress: setProgress,
      });
      setSuccess("Document uploaded.");
      form.reset();
      setTitle("");
    } catch (caught) {
      const message =
        caught instanceof SydneyApiError
          ? caught.detail
          : "Upload failed. Please try again.";
      setError(message);
    } finally {
      setProgress(null);
    }
  }

  return (
    <form
      ref={formRef}
      className="sydney-panel sydney-uploader"
      onSubmit={handleSubmit}
    >
      <h3>Add document</h3>

      <label htmlFor="sydney-document-title">Document title</label>
      <input
        id="sydney-document-title"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Optional title"
      />

      <label htmlFor="sydney-document-file">Document file</label>
      <input
        id="sydney-document-file"
        name="file"
        type="file"
        accept={ACCEPTED}
        required
      />

      <button type="submit" disabled={upload.isPending}>
        {upload.isPending ? "Uploading…" : "Upload document"}
      </button>

      {progress != null && (
        <div
          className="sydney-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <div
            className="sydney-progress-bar"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}

      <p aria-live="polite" className="sydney-muted">
        {error || success}
      </p>
    </form>
  );
};

export default DocumentUploader;
