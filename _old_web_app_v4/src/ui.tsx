import { Component, createContext, useCallback, useContext, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeOff, X } from "lucide-react";

// ---- toasts ----
type Toast = { id: number; text: string; kind: "info" | "error" };
const ToastCtx = createContext<(text: string, kind?: "info" | "error") => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: "info" | "error" = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 6000 : 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-host" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} role={t.kind === "error" ? "alert" : "status"} className={`toast ${t.kind === "error" ? "error" : ""}`}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

// ---- dialog ----
// Only the top-most dialog responds to Escape, focus is trapped inside it and
// restored on close, and body scroll is locked while any dialog is open.
const dialogStack: symbol[] = [];
let scrollLocks = 0;
let savedOverflow = "";

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const id = Symbol("dialog");
    const opener = document.activeElement as HTMLElement | null;
    dialogStack.push(id);
    if (scrollLocks++ === 0) { savedOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; }
    const el = ref.current;
    (el?.querySelector<HTMLElement>("input:not([type=checkbox]), textarea, select") ?? el?.querySelector<HTMLElement>("button"))?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (dialogStack[dialogStack.length - 1] !== id) return; // only the top dialog reacts
      if (e.key === "Escape") { e.stopPropagation(); onCloseRef.current(); return; }
      if (e.key === "Tab" && el) {
        const items = [...el.querySelectorAll<HTMLElement>("button:not([disabled]), input, select, textarea, a[href], [tabindex]:not([tabindex='-1'])")]
          .filter((n) => n.offsetParent !== null || n === document.activeElement);
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = dialogStack.indexOf(id); if (i >= 0) dialogStack.splice(i, 1);
      if (--scrollLocks === 0) document.body.style.overflow = savedOverflow;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} style={wide ? { width: "min(820px, 100%)" } : undefined}>
        <div className="row between" style={{ marginBottom: "var(--space-2)", flexWrap: "nowrap", alignItems: "flex-start" }}>
          <h2 id={titleId} style={{ margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>{title}</h2>
          <button className="btn ghost icon sm" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div style={{ marginTop: "var(--space-4)" }}>{children}</div>
      </div>
    </div>
  );
}

export function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return (
    <span className="pwd-wrap">
      <input {...props} type={show ? "text" : "password"} />
      <button type="button" className="pwd-eye"
        aria-label={show ? "Hide password" : "Show password"}
        onClick={() => setShow((s) => !s)}>
        {show ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty">{icon}<h3>{title}</h3>{children && <div className="small">{children}</div>}</div>;
}

export function ErrorBox({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="alert error" role="alert">{error instanceof Error ? error.message : String(error)}</div>;
}

export function Skeleton({ h = 16, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} aria-hidden="true" />;
}

export function SkeletonRows({ n = 4 }: { n?: number }) {
  return <div className="stack">{Array.from({ length: n }, (_, i) => <Skeleton key={i} h={44} />)}</div>;
}

// ---- formatting ----
export const fmtBytes = (b: number) => b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`;
export const fmtMs = (ms?: number | null) => ms == null ? "—" : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
export const fmtPct = (v?: number | null) => v == null ? "—" : `${(v * 100).toFixed(0)}%`;
export const fmtNum = (v?: number | null, d = 2) => v == null ? "—" : Number(v).toFixed(d);
export function fmtDate(v: string | number | null | undefined) {
  if (v == null || v === "") return "—";
  const d = typeof v === "number" ? new Date(v > 1e12 ? v : v * 1000) : new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
export function relTime(v: number) {
  const ms = v > 1e12 ? v : v * 1000;
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ms).toLocaleDateString();
}

// ---- error boundary ----
// A render error shows a recoverable message instead of a blank screen.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error("Render error:", error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page" role="alert">
        <h1 className="page-title">Something went wrong on this screen</h1>
        <p className="page-sub">Your data is safe. Reload to continue, or go back to chat.</p>
        <div className="row" style={{ marginTop: "var(--space-4)" }}>
          <button className="btn primary" onClick={() => location.reload()}>Reload</button>
          <button className="btn ghost" onClick={() => { this.setState({ error: null }); location.assign("/chat"); }}>Go to chat</button>
        </div>
        <pre className="xs muted" style={{ marginTop: "var(--space-4)", whiteSpace: "pre-wrap" }}>{this.state.error.message}</pre>
      </div>
    );
  }
}
