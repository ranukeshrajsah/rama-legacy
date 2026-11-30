// V4 Monitors — web monitor CRUD, run-now, and alert history.
// Backed by /api/v4/web/monitors* (OWIS monitoring). Health-gated; degrades
// to an unavailable state when the surface is not mounted.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Play, Plus, Radar, Trash2 } from "lucide-react";
import { isV4Unavailable, useV4Health, v4Api, type V4Monitor, type V4MonitorAlert } from "../lib/v4Api";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";

function monitorId(m: V4Monitor): string {
  return m.monitor_id ?? m.id ?? "";
}

function isEnabled(m: V4Monitor): boolean {
  if (typeof m.enabled === "boolean") return m.enabled;
  return (m.status ?? "").toLowerCase() !== "disabled" && (m.status ?? "").toLowerCase() !== "paused";
}

function CreateMonitorDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [url, setUrl] = useState("");
  const [schedule, setSchedule] = useState("");
  const m = useMutation({
    mutationFn: () => v4Api.createMonitor({
      name: name.trim() || undefined,
      query: query.trim() || undefined,
      url: url.trim() || undefined,
      schedule: schedule.trim() || undefined,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["v4-monitors"] });
      qc.invalidateQueries({ queryKey: ["v4-alerts"] });
      onClose();
      toast("Monitor created", "info");
    },
  });
  return (
    <Dialog title="New monitor" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="Name"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Competitor pricing" /></Field>
        <Field label="Search query" hint="Used for recurring web searches."><input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. rama research platform pricing" /></Field>
        <Field label="URL" hint="Or watch a specific page for changes."><input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></Field>
        <Field label="Schedule" hint="Optional cron-ish expression, e.g. 0 */6 * * *"><input className="input" value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="0 */6 * * *" /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={m.isPending || (!query.trim() && !url.trim())}>Create monitor</button>
        </div>
      </form>
    </Dialog>
  );
}

function AlertRow({ a }: { a: V4MonitorAlert }) {
  return (
    <div className="row between" style={{ padding: "8px 4px", borderTop: "1px solid var(--border)", gap: 10 }}>
      <div style={{ minWidth: 0 }}>
        <div className="small" style={{ fontWeight: 600 }}>{a.title ?? a.message ?? "Alert"}</div>
        {a.url && <a className="xs muted" href={a.url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: "anywhere" }}>{a.url}</a>}
      </div>
      <div className="row" style={{ gap: 8, flex: "none" }}>
        {a.severity && <span className={`badge ${a.severity === "high" || a.severity === "critical" ? "danger" : a.severity === "medium" ? "warn" : ""}`}>{a.severity}</span>}
        {a.created_at && <span className="xs muted">{fmtDate(a.created_at)}</span>}
      </div>
    </div>
  );
}

export default function Monitors() {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const [creating, setCreating] = useState(false);
  const [expandedAlerts, setExpandedAlerts] = useState<string | null>(null);

  const monitorsQ = useQuery({
    queryKey: ["v4-monitors"],
    queryFn: () => v4Api.listMonitors(),
    enabled: health.available,
    retry: false,
    refetchInterval: 30_000,
  });
  const alertsQ = useQuery({
    queryKey: ["v4-alerts"],
    queryFn: () => v4Api.listAlerts({ limit: 100 }),
    enabled: health.available,
    retry: false,
  });
  const perMonitorAlertsQ = useQuery({
    queryKey: ["v4-monitor-alerts", expandedAlerts],
    queryFn: () => v4Api.listMonitorAlerts(expandedAlerts!),
    enabled: health.available && !!expandedAlerts,
    retry: false,
  });

  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["v4-monitors"] });
      qc.invalidateQueries({ queryKey: ["v4-alerts"] });
      qc.invalidateQueries({ queryKey: ["v4-monitor-alerts"] });
      toast("Monitor updated", "info");
    },
    onError: (e) => toast(isV4Unavailable(e) ? "Monitor endpoint unavailable" : (e instanceof Error ? e.message : "Action failed"), "error"),
  });

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Monitors</h1></div>
        <Empty title="V4 monitors unavailable" icon={<Radar size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const monitors = monitorsQ.data ?? [];
  const alerts = alertsQ.data ?? [];
  const unavailable = isV4Unavailable(monitorsQ.error) || isV4Unavailable(alertsQ.error);
  const expandedAlertsList = expandedAlerts ? (perMonitorAlertsQ.data ?? []) : [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Monitors</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Recurring web watches — searches and page changes with alert history.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} /> New monitor</button>
      </div>

      {unavailable ? (
        <Empty title="Monitor endpoints unavailable" icon={<Radar size={28} />}>
          The /api/v4/web/monitors surface is not mounted on this server.
        </Empty>
      ) : (
        <>
          <div className="card">
            <h2 className="card-title"><Radar size={15} style={{ verticalAlign: -2 }} /> Monitors ({monitors.length})</h2>
            {monitorsQ.isLoading ? <SkeletonRows n={3} /> : monitors.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No monitors yet — create one to start watching the web.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Name</th><th>Target</th><th>Schedule</th><th>Status</th><th>Last run</th><th></th></tr>
                  </thead>
                  <tbody>
                    {monitors.map((m) => {
                      const id = monitorId(m);
                      const enabled = isEnabled(m);
                      return (
                        <tr key={id}>
                          <td className="small" style={{ fontWeight: 600 }}>{m.name ?? id.slice(0, 8)}</td>
                          <td className="small" style={{ maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {m.query ?? m.url ?? "—"}
                          </td>
                          <td className="small muted">{m.schedule ?? "—"}</td>
                          <td>
                            <span className={`badge ${enabled ? "ok" : ""}`}>{enabled ? "enabled" : (m.status ?? "disabled")}</span>
                          </td>
                          <td className="small muted">{m.last_run_at ? fmtDate(m.last_run_at) : "—"}{m.last_status ? ` · ${m.last_status}` : ""}</td>
                          <td>
                            <div className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                              <button className="btn ghost sm" title="Run now" disabled={act.isPending}
                                onClick={() => act.mutate(() => v4Api.runMonitor(id))}>
                                <Play size={13} /> Run
                              </button>
                              <button className="btn ghost sm" disabled={act.isPending}
                                onClick={() => act.mutate(() => v4Api.updateMonitor(id, { enabled: !enabled, status: enabled ? "disabled" : "enabled" }))}>
                                {enabled ? "Disable" : "Enable"}
                              </button>
                              <button className="btn ghost sm" title="Alert history" aria-expanded={expandedAlerts === id}
                                onClick={() => setExpandedAlerts(expandedAlerts === id ? null : id)}>
                                <BellRing size={13} />
                              </button>
                              <button className="btn ghost sm" title="Delete" disabled={act.isPending}
                                onClick={() => { if (window.confirm(`Delete monitor "${m.name ?? id}"?`)) act.mutate(() => v4Api.deleteMonitor(id)); }}>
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
            {expandedAlerts && (
              <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                <div className="row between">
                  <span className="small" style={{ fontWeight: 600 }}>Alert history</span>
                  <button className="btn ghost sm" onClick={() => setExpandedAlerts(null)}>Close</button>
                </div>
                {perMonitorAlertsQ.isLoading ? <SkeletonRows n={2} /> : expandedAlertsList.length === 0 ? (
                  <p className="small muted" style={{ margin: "8px 0 0" }}>No alerts for this monitor.</p>
                ) : expandedAlertsList.map((a, i) => <AlertRow key={a.alert_id ?? a.id ?? i} a={a} />)}
              </div>
            )}
          </div>

          <div className="card">
            <h2 className="card-title"><BellRing size={15} style={{ verticalAlign: -2 }} /> Recent alerts ({alerts.length})</h2>
            {alertsQ.isLoading ? <SkeletonRows n={3} /> : alerts.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No alerts yet.</p>
            ) : (
              alerts.slice(0, 50).map((a, i) => <AlertRow key={a.alert_id ?? a.id ?? i} a={a} />)
            )}
          </div>
        </>
      )}

      {creating && <CreateMonitorDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
