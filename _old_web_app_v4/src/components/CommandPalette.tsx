import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";

type Item = { label: string; run: () => void };

const LIST_ID = "command-palette-list";
const optId = (n: number) => `command-palette-opt-${n}`;

// Ctrl/Cmd+K opens it; arrows move, Enter runs, Escape closes.
export function CommandPalette({ isAdmin }: { isAdmin: boolean }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const items: Item[] = useMemo(() => {
    const go = (label: string, path: string) => ({ label, run: () => nav(path) });
    const list = [go("New chat", "/chat"), go("Go to Chat", "/chat"), go("Go to Library", "/knowledge"), go("Go to Projects", "/projects"), go("Go to Settings", "/settings")];
    if (isAdmin) list.push(go("Go to Models", "/models"), go("Go to Evaluation", "/evaluation"), go("Go to Users & trust", "/admin"), go("Go to Logs", "/logs"));
    return list;
  }, [nav, isAdmin]);

  const shown = items.filter((i) => i.label.toLowerCase().includes(q.trim().toLowerCase()));
  const activeId = shown.length ? optId(idx) : undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!open) return;
    setQ(""); setIdx(0);
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  if (!open) return null;
  const pick = (i: Item) => { setOpen(false); i.run(); };

  // Keep Tab cycling inside the palette while it is open.
  const onRootKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !rootRef.current) return;
    const focusables = [...rootRef.current.querySelectorAll<HTMLElement>("input, button")].filter((n) => !n.hasAttribute("disabled"));
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" ref={rootRef} onKeyDown={onRootKeyDown}>
        <div className="palette-input"><Search size={16} aria-hidden="true" />
          <input ref={inputRef} value={q} placeholder="Type a command or page" aria-label="Command"
            role="combobox" aria-expanded="true" aria-controls={LIST_ID} aria-activedescendant={activeId}
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((n) => Math.min(n + 1, shown.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((n) => Math.max(n - 1, 0)); }
              else if (e.key === "Enter" && shown[idx]) pick(shown[idx]);
            }} />
        </div>
        <ul className="palette-list" role="listbox" id={LIST_ID} aria-label="Commands">
          {shown.map((i, n) => (
            <li key={i.label} role="presentation">
              <button id={optId(n)} className={`palette-item${n === idx ? " active" : ""}`} role="option" aria-selected={n === idx}
                ref={n === idx ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                onMouseEnter={() => setIdx(n)} onClick={() => pick(i)}>{i.label}</button>
            </li>
          ))}
          {!shown.length && (
            <li role="option" aria-selected={false} aria-disabled="true" className="xs muted" style={{ padding: "var(--space-3)" }}>No matches</li>
          )}
        </ul>
        <div className="xs faint" style={{ padding: "var(--space-2) var(--space-3)" }}>↑ ↓ to move · Enter to open · Esc to close</div>
      </div>
    </div>
  );
}
