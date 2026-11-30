import type { CanvasItemType } from "../../lib/sydneyApi";

export type CanvasTypeMeta = {
  value: CanvasItemType;
  label: string;
  /** badge modifier class — "" renders the neutral badge */
  badge: "" | "accent" | "ok" | "warn" | "danger";
};

export const CANVAS_TYPES: CanvasTypeMeta[] = [
  { value: "question", label: "Question", badge: "accent" },
  { value: "claim", label: "Claim", badge: "" },
  { value: "evidence", label: "Evidence", badge: "ok" },
  { value: "note", label: "Note", badge: "" },
  { value: "task", label: "Task", badge: "warn" },
  { value: "deliverable", label: "Deliverable", badge: "ok" },
];

export function typeMeta(type: string): CanvasTypeMeta {
  return (
    CANVAS_TYPES.find((t) => t.value === type) ?? {
      value: type as CanvasItemType,
      label: type.charAt(0).toUpperCase() + type.slice(1),
      badge: "" as const,
    }
  );
}

export function statusBadgeClass(status?: string): "" | "accent" | "ok" | "warn" | "danger" {
  const s = (status ?? "").toLowerCase();
  if (!s) return "";
  if (/done|resolved|verified|complete|closed/.test(s)) return "ok";
  if (/block|fail|reject|conflict/.test(s)) return "danger";
  if (/progress|wip|pending|open|todo|draft/.test(s)) return "warn";
  return "";
}
