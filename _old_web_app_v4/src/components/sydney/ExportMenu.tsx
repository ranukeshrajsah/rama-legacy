import React, { useState } from "react";
import { useExportChat } from "../../hooks/useSydneyQueries";
import type { ExportFormat } from "../../lib/sydneyApi";

type Props = {
  chatId: string;
};

export const ExportMenu: React.FC<Props> = ({ chatId }) => {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const exportChat = useExportChat();

  async function handleExport(format: ExportFormat) {
    setError("");
    setStatus(`Preparing ${format.toUpperCase()} export…`);

    try {
      await exportChat.mutateAsync({ chatId, format });
      setStatus(`${format.toUpperCase()} export requested.`);
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Export failed.";
      setError(
        message.toLowerCase().includes("renderer")
          ? "PDF or DOCX renderer is not configured. Markdown export may still be available."
          : message,
      );
      setStatus("");
    }
  }

  return (
    <div className="sydney-export-menu">
      <button
        type="button"
        onClick={() => void handleExport("md")}
        disabled={exportChat.isPending}
      >
        Export Markdown
      </button>
      <button
        type="button"
        onClick={() => void handleExport("pdf")}
        disabled={exportChat.isPending}
      >
        Export PDF
      </button>
      <button
        type="button"
        onClick={() => void handleExport("docx")}
        disabled={exportChat.isPending}
      >
        Export DOCX
      </button>

      <p aria-live="polite" className="sydney-muted">
        {error || status}
      </p>
    </div>
  );
};

export default ExportMenu;
