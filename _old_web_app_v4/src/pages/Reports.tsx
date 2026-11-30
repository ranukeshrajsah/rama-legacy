// V4 Reports — report list, generation, download, plus an analytics summary.
// Backed by /api/v4/reports* and /api/v4/analytics*. Health-gated.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Download, FileText, Plus, Trash2 } from "lucide-react";
import { isV4Unavailable, useV4Health, v4Api, type V4Analytics, type V4Report } from "../lib/v4Api";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";

const FORMATS = ["markdown", "html", "docx", "pdf"] as const;

function reportId(r: V4Report): string {
  return r.report_id ?? r.id ?? "";
}

function reportTitle(r: V4Report): string {
  return r.title ?? r.name ?? reportId(r).slice(0, 8);
}

function reportFormats(r: V4Report): string[] {
  const fmts = (r.files ?? []).map((f) => f.format).filter((f): f is string => !!f);
  if (fmts.length) return fmts;
  return r.format ? [r.format] : ["markdown"];
}

function statusBadge(status?: string) {
  const s = (status ?? "").toLowerCase();
  const cls = s === "ready" || s === "completed" || s === "done" ? "ok" : s === "failed" || s === "error" ? "danger" : s === "generating" || s === "running" ? "accent" : "";
  return <span className={`badge ${cls}`}>{status ?? "unknown"}</span>;
}

function AnalyticsCard({ analytics }: { analytics: V4Analytics | undefined }) {
  if (!analytics) return null;
  const groups: [string, Record<string, number> | undefined][] = [
    ["Missions", analytics.missions], ["Searches", analytics.searches],
    ["Sources", analytics.sources], ["Claims", analytics.claims],
    ["Monitors", analytics.monitors], ["Memory", analytics.memory],
    ["Workflows", analytics.workflows], ["Reports", analytics.reports],
  ];
  const totals = analytics.totals ?? {};
  const series = analytics.series ?? [];
  const entries = Object.entries(totals).slice(0, 8);
  return (
    <div className="card">
      <h2 className="card-title"><BarChart3 size={15} style={{ verticalAlign: -2 }} /> Analytics</h2>
      <div className="grid grid-4" style={{ marginBottom: series.length ? 12 : 0 }}>
        {groups.map(([label, g]) => {
          const total = g ? Object.values(g).reduce((a, b) => a + (typeof b === "number" ? b : 0), 0) : null;
          if (total == null) return null;
          return (
            <div key={label} className="card" style={{ padding: "10px 14px", background: "var(--surface-sunk, #efe9de)" }}>
              <div className="xs muted">{label}</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{total}</div>
            </div>
          );
        })}
        {entries.map(([k, v]) => (
          <div key={k} className="card" style={{ padding: "10px 14px", background: "var(--surface-sunk, #efe9de)" }}>
            <div className="xs muted">{k.replace(/_/g, " ")}</div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{typeof v === "number" ? v : String(v)}</div>
          </div>
        ))}
      </div>
      {series.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Bucket</th><th className="num">Value</th></tr></thead>
            <tbody>
              {series.slice(0, 30).map((s, i) => (
                <tr key={i}>
                  <td className="small">{s.label ?? `#${i + 1}`}</td>
                  <td className="num small">{typeof s.value === "number" ? s.value : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function GenerateDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<string>("markdown");
  const [query, setQuery] = useState("");
  const [missionId, setMissionId] = useState("");
  const m = useMutation({
    mutationFn: () => v4Api.createReport({
      title: title.trim() || undefined,
      formats: [format],
      research: query.trim() ? { query: query.trim() } : undefined,
      mission_id: missionId.trim() || undefined,
    }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["v4-reports"] });
      onClose();
      toast(`Report ${r.status === "ready" || r.report ? "generated" : "queued"}`, "info");
    },
  });
  return (
    <Dialog title="Generate report" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="Title"><input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Q3 market scan" /></Field>
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
          <Field label="Format">
            <select className="select" value={format} onChange={(e) => setFormat(e.target.value)}>
              {FORMATS.map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
            </select>
          </Field>
          <Field label="Mission ID" hint="Optional — report on an existing mission.">
            <input className="input" value={missionId} onChange={(e) => setMissionId(e.target.value)} placeholder="mission id" />
          </Field>
        </div>
        <Field label="Research query" hint="Optional — ad-hoc research subject for the report."><input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. EU AI Act enforcement" /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={m.isPending}>{m.isPending ? "Generating…" : "Generate"}</button>
        </div>
      </form>
    </Dialog>
  );
}

export default function Reports() {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const [generating, setGenerating] = useState(false);

  const reportsQ = useQuery({
    queryKey: ["v4-reports"],
    queryFn: () => v4Api.listReports({ limit: 100 }),
    enabled: health.available,
    retry: false,
    refetchInterval: 15_000,
  });
  const analyticsQ = useQuery({
    queryKey: ["v4-analytics"],
    queryFn: () => v4Api.analytics().catch(() => v4Api.analyticsSummary()),
    enabled: health.available,
    retry: false,
  });

  const download = useMutation({
    mutationFn: (v: { id: string; fmt: string }) => v4Api.downloadReport(v.id, v.fmt),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast("Download started", "info");
    },
    onError: (e) => toast(isV4Unavailable(e) ? "Report download unavailable" : (e instanceof Error ? e.message : "Download failed"), "error"),
  });

  const remove = useMutation({
    mutationFn: (id: string) => v4Api.deleteReport(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["v4-reports"] });
      toast("Report deleted", "info");
    },
    onError: (e) => toast(e instanceof Error ? e.message : "Delete failed", "error"),
  });

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Reports</h1></div>
        <Empty title="V4 reports unavailable" icon={<FileText size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const reports = reportsQ.data ?? [];
  const unavailable = isV4Unavailable(reportsQ.error);
  const analyticsUnavailable = isV4Unavailable(analyticsQ.error);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Reports</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Generate, download and manage research reports.</p>
        </div>
        <button className="btn primary" onClick={() => setGenerating(true)}><Plus size={15} /> Generate report</button>
      </div>

      {!analyticsUnavailable && <AnalyticsCard analytics={analyticsQ.data} />}

      {unavailable ? (
        <Empty title="Report endpoints unavailable" icon={<FileText size={28} />}>
          The /api/v4/reports surface is not mounted on this server.
        </Empty>
      ) : (
        <div className="card">
          <h2 className="card-title"><FileText size={15} style={{ verticalAlign: -2 }} /> Reports ({reports.length})</h2>
          {reportsQ.isLoading ? <SkeletonRows n={4} /> : reports.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>No reports yet — generate one to get started.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr><th>Title</th><th>Kind</th><th>Format</th><th>Status</th><th>Created</th><th></th></tr>
                </thead>
                <tbody>
                  {reports.map((r) => {
                    const id = reportId(r);
                    return (
                      <tr key={id}>
                        <td className="small" style={{ fontWeight: 600 }}>{reportTitle(r)}</td>
                        <td className="small muted">{r.kind ?? "—"}</td>
                        <td className="small muted">{reportFormats(r).join(", ")}</td>
                        <td>{statusBadge(r.status)}</td>
                        <td className="small muted">{r.created_at ? fmtDate(r.created_at) : "—"}</td>
                        <td>
                          <div className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                            {reportFormats(r).map((fmt) => (
                              <button key={fmt} className="btn ghost sm" disabled={download.isPending}
                                onClick={() => download.mutate({ id, fmt })}>
                                <Download size={13} /> {fmt.toUpperCase()}
                              </button>
                            ))}
                            <button className="btn ghost sm" title="Delete" disabled={remove.isPending}
                              onClick={() => { if (window.confirm(`Delete report "${reportTitle(r)}"?`)) remove.mutate(id); }}>
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {generating && <GenerateDialog onClose={() => setGenerating(false)} />}
    </div>
  );
}
