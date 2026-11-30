import React from "react";
import type { SydneyCitationReport } from "./types";

type Props = {
  report?: SydneyCitationReport;
};

export const CitationReport: React.FC<Props> = ({ report }) => {
  if (!report) {
    return null;
  }

  const hasIssues =
    Boolean(report.unknown_ids?.length) ||
    Boolean(report.duplicates?.length) ||
    Boolean(report.malformed?.length);

  return (
    <div className="sydney-panel sydney-citations">
      <strong>
        Citations{" "}
        {report.valid && !hasIssues ? (
          <span className="sydney-status-ok">valid</span>
        ) : (
          <span className="sydney-status-warning">needs review</span>
        )}
      </strong>

      {report.citations?.length ? (
        <p>
          Cited:{" "}
          {report.citations.map((citation, index) => (
            <code key={`${citation}-${index}`}>{citation}</code>
          ))}
        </p>
      ) : (
        <p className="sydney-muted">No citations supplied.</p>
      )}

      {report.unknown_ids?.length ? (
        <p className="sydney-status-danger">
          Unknown citation IDs: {report.unknown_ids.join(", ")}
        </p>
      ) : null}

      {report.duplicates?.length ? (
        <p className="sydney-status-warning">
          Duplicate citations: {report.duplicates.join(", ")}
        </p>
      ) : null}
    </div>
  );
};

export default CitationReport;
