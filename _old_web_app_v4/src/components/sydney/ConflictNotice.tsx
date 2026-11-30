import React from "react";
import type { SydneyConflict } from "./types";

type Props = {
  conflicts?: SydneyConflict[];
};

export const ConflictNotice: React.FC<Props> = ({ conflicts }) => {
  if (!conflicts?.length) {
    return null;
  }

  return (
    <div
      className="sydney-panel sydney-conflicts"
      role="note"
      aria-live="polite"
    >
      <strong>
        Possible source disagreement{" "}
        <span className="badge warn">advisory</span>
      </strong>
      <p>
        These sources overlap but may not agree. Review the original records
        before treating either claim as settled.
      </p>
      <ul>
        {conflicts.map((conflict, index) => (
          <li
            key={`${conflict.source_a}-${conflict.source_b}-${index}`}
          >
            <code>{conflict.source_a}</code> and{" "}
            <code>{conflict.source_b}</code>{" "}
            {conflict.disagreement_signal
              ? "show a disagreement signal."
              : "overlap substantially."}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ConflictNotice;
