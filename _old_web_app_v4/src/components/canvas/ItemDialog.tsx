import { useState, type FormEvent } from "react";
import type { CanvasItem, CanvasItemType } from "../../lib/sydneyApi";
import { Dialog, ErrorBox, Field } from "../../ui";
import { CANVAS_TYPES } from "./meta";

export type ItemDraft = {
  type: CanvasItemType;
  text: string;
  status: string;
};

export function ItemDialog({
  initial,
  saving,
  error,
  onSave,
  onClose,
}: {
  initial?: CanvasItem | null;
  saving?: boolean;
  error?: unknown;
  onSave: (draft: ItemDraft) => void;
  onClose: () => void;
}) {
  const [type, setType] = useState<CanvasItemType>(
    (CANVAS_TYPES.some((t) => t.value === initial?.type)
      ? initial?.type
      : "note") as CanvasItemType,
  );
  const [text, setText] = useState(initial?.text ?? "");
  const [status, setStatus] = useState(initial?.status ?? "");

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || saving) return;
    onSave({ type, text: text.trim(), status: status.trim() });
  };

  return (
    <Dialog title={initial ? "Edit item" : "Add canvas item"} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <ErrorBox error={error} />
        <Field label="Type">
          <div className="row" role="radiogroup" aria-label="Item type" style={{ flexWrap: "wrap", gap: 6 }}>
            {CANVAS_TYPES.map((t) => (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={type === t.value}
                className={`chip${type === t.value ? " active" : ""}`}
                onClick={() => setType(t.value)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Text" hint="Enter submits · Shift+Enter for a new line">
          <textarea
            className="textarea"
            rows={4}
            maxLength={10000}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                submit();
              }
            }}
          />
        </Field>
        <Field label="Status" hint="Optional — e.g. open, in progress, verified">
          <input
            className="input"
            maxLength={60}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          />
        </Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!text.trim() || saving}>
            {saving ? "Saving…" : initial ? "Save changes" : "Add item"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
