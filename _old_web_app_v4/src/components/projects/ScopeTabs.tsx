import type { ProjectScope } from "../../lib/sydneyApi";

const SCOPES: { value: ProjectScope; label: string }[] = [
  { value: "mine", label: "Mine" },
  { value: "org", label: "Shared with me" },
  { value: "all", label: "All" },
];

export function ProjectScopeTabs({
  value,
  onChange,
}: {
  value: ProjectScope;
  onChange: (scope: ProjectScope) => void;
}) {
  return (
    <div className="sydney-tabs" role="tablist" aria-label="Project scope">
      {SCOPES.map((s) => (
        <button
          key={s.value}
          type="button"
          role="tab"
          aria-selected={value === s.value}
          className={value === s.value ? "active" : ""}
          onClick={() => onChange(s.value)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
