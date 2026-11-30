import React from "react";
import CitationReport from "./CitationReport";
import ConflictNotice from "./ConflictNotice";
import SourcesPanel from "./SourcesPanel";
import type { SydneyChatBlock, SydneySource } from "./types";

type Props = {
  sydney?: SydneyChatBlock | null;
  /** Called when a retrieval source id is activated (e.g. open it as evidence). */
  onSourceClick?: (source: SydneySource) => void;
};

export const SydneyChatExtras: React.FC<Props> = ({ sydney, onSourceClick }) => {
  if (!sydney) {
    return null;
  }

  return (
    <div className="sydney-chat-extras">
      <CitationReport report={sydney.citation_report} />
      <SourcesPanel sources={sydney.sources} onSelect={onSourceClick} />
      <ConflictNotice conflicts={sydney.conflicts} />

      {sydney.shadow_source_ids?.length ? (
        <details className="sydney-panel sydney-shadow-sources">
          <summary>Shadow retrieval sources</summary>
          <p className="sydney-muted">
            Sydney retrieval is running in shadow mode. These sources were
            retrieved for comparison and are not necessarily used in the
            delivered answer.
          </p>
          <ul>
            {sydney.shadow_source_ids.map((sourceId) => (
              <li key={sourceId}>
                <code>{sourceId}</code>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
};

export default SydneyChatExtras;
