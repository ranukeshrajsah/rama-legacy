import { useEffect, useRef, useState } from "react";
import { ClipboardCopy, Download, Eraser } from "lucide-react";
import { fmtDate, useToast } from "../ui";

type LogRow = { id: number; ts: number; user_id?: string; username?: string; via?: string;
  ip?: string; method?: string; path?: string; category?: string; action?: string;
  detail?: string; status?: number | null; latency_ms?: number | null };

const statusBadge = (s?: number | null) => {
  if (s == null) return <span className="badge">event</span>;
  const cls = s < 300 ? "ok" : s < 400 ? "accent" : "danger";
  return <span className={`badge ${cls}`}>{s}</span>;
};

export default function Logs() {
  const toast = useToast();



  const [live, setLive] = useState<LogRow[]>([]);
  const liveRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false); pausedRef.current = paused;

  useEffect(() => {
    const es = new EventSource("/api/logs/stream");
    es.onmessage = (e) => {
      if (pausedRef.current) return;
      try {
        const row = JSON.parse(e.data) as LogRow;
        setLive((prev) => { const n = [row, ...prev]; return n.length > 500 ? n.slice(0, 500) : n; });
      } catch { /* ignore */ }
    };
    return () => es.close();
  }, []);
  useEffect(() => {
    if (!pausedRef.current && liveRef.current) liveRef.current.scrollTop = 0;
  }, [live]);



  const consoleText = () => live.map((r) =>
    `[${new Date((r.ts ?? 0) * 1000).toISOString()}] ${r.status ?? "event"} [${r.category ?? "?"}] ` +
    `${r.action ?? `${r.method ?? ""} ${r.path ?? ""}`} · ${r.username ?? r.via ?? "anon"}` +
    `${r.ip ? ` · ${r.ip}` : ""}${r.latency_ms != null ? ` · ${Math.round(r.latency_ms)}ms` : ""}` +
    `${r.detail ? `\n    ${r.detail}` : ""}`).join("\n");

  const copyConsole = async () => {
    const text = consoleText();
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea"); ta.value = text;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
    }
    toast(`Copied ${live.length} log lines`, "info");
  };
  const exportConsole = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([consoleText()], { type: "text/plain" }));
    a.download = `rama-console-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.log`;
    a.click(); URL.revokeObjectURL(a.href);
  };

  return (
    <div className="page">
      <div className="row between wrap">
        <div>
          <h1>Activity log</h1>
          <p className="muted">Live activity console — every user and system action on this server.</p>
        </div>
        <div className="row" style={{ gap: 6 }}>

        </div>
      </div>


      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <div className="row between" style={{ padding: "8px 14px", borderBottom: "1px solid var(--border)" }}>
            <span className="mono xs faint">live tail — every API request, UI event and system action</span>
            <div className="row" style={{ gap: 4 }}>
              <button className="btn ghost sm" onClick={copyConsole}><ClipboardCopy size={13} /> Copy</button>
              <button className="btn ghost sm" onClick={exportConsole}><Download size={13} /> Export</button>
              <button className="btn ghost sm" onClick={() => setLive([])}><Eraser size={13} /> Clear</button>
              <button className="btn ghost sm" onClick={() => setPaused(!paused)}>{paused ? "Resume" : "Pause"}</button>
            </div>
          </div>
          <div ref={liveRef} className="mono xs" style={{ height: "60dvh", overflowY: "auto", padding: "10px 14px", background: "var(--surface-sunk)", fontSize: 12, lineHeight: 1.6 }}>
            {live.length === 0 && <div className="faint">Waiting for activity…</div>}
            {live.map((r) => (
              <div key={r.id} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                <span className="faint">{fmtDate(r.ts)}</span>{" "}
                {statusBadge(r.status)}{" "}
                <span className="badge accent">{r.category ?? "?"}</span>{" "}
                <span style={{ color: r.status != null && r.status >= 400 ? "var(--danger)" : "var(--text)" }}>
                  {r.action ?? `${r.method ?? ""} ${r.path ?? ""}`}
                </span>
                <span className="faint"> · {r.username ?? r.via ?? "anon"}{r.ip ? ` · ${r.ip}` : ""}{r.latency_ms != null ? ` · ${Math.round(r.latency_ms)}ms` : ""}</span>
                {r.detail && <div className="faint" style={{ paddingLeft: 12 }}>{r.detail}</div>}
              </div>
            ))}
          </div>
        </div>
    </div>
  );
}
