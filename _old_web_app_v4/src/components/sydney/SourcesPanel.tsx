import React from "react";
import type { SydneyFreshness, SydneySource } from "./types";

type Props = {
  sources?: SydneySource[];
  defaultOpen?: boolean;
  /** When provided, each source id becomes a button that opens the evidence. */
  onSelect?: (source: SydneySource) => void;
};

function isStale(source: SydneySource): boolean {
  return source.freshness?.stale === true || source.stale === true;
}

function isPinned(source: SydneySource): boolean {
  return source.pinned === true || source.metadata?.pinned === true;
}

function freshnessTitle(freshness: SydneyFreshness | null | undefined): string {
  const parts = [
    "This document was re-parsed after it was indexed, so this source may not reflect the latest text.",
  ];
  if (freshness?.version != null) {
    parts.push(`version ${freshness.version}`);
  }
  if (freshness?.status) {
    parts.push(`status ${freshness.status}`);
  }
  if (freshness?.sha256) {
    parts.push(`sha256 ${freshness.sha256.slice(0, 12)}`);
  }
  return parts.join(" · ");
}

export const SourcesPanel: React.FC<Props> = ({
  sources,
  defaultOpen = false,
  onSelect,
}) => {
  if (!sources?.length) {
    return null;
  }

  return (
    <details className="sydney-panel sydney-sources" open={defaultOpen}>
      <summary>Sources ({sources.length})</summary>
      <ul className="sydney-source-list">
        {sources.map((source) => (
          <li key={source.id}>
            <div className="sydney-source-heading">
              {onSelect ? (
                <button
                  type="button"
                  className="sydney-source-open"
                  onClick={() => onSelect(source)}
                  aria-label={`Open source ${source.id} in the evidence panel`}
                >
                  <code>{source.id}</code>
                </button>
              ) : (
                <code>{source.id}</code>
              )}
              {typeof source.score === "number" && (
                <span className="sydney-muted">
                  relevance {source.score.toFixed(3)}
                </span>
              )}
              {isPinned(source) && (
                <span
                  className="badge accent"
                  title="Pinned by conflict resolution — this source was selected to resolve a conflict."
                >
                  pinned
                </span>
              )}
              {isStale(source) && (
                <span
                  className="badge warn"
                  title={freshnessTitle(source.freshness)}
                >
                  re-parsed since indexing
                </span>
              )}
            </div>
            {source.text && <p>{source.text}</p>}
            {(source.page != null || source.section) && (
              <p className="sydney-muted">
                {source.page != null && <span>Page {source.page}</span>}
                {source.section && <span> · {source.section}</span>}
              </p>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
};

export default SourcesPanel;
