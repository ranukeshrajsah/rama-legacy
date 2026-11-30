// V4 Workflows — automation workflow list / create / enable / run + history.
// Backed by /api/v4/workflows* and /api/v4/workflow-runs*. Health-gated.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitBranch, Play, Plus, Trash2, Workflow } from "lucide-react";
import { isV4Unavailable, useV4Health, v4Api, type V4Workflow, type V4WorkflowRun } from "../lib/v4Api";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";

function wfId(w: V4Workflow): string {
  return w.workflow_id ?? w.id ?? "";
}

function wfName(w: V4Workflow): string {
  return w.name ?? w.title ?? wfId(w).slice(0, 8);
}

function wfEnabled(w: V4Workflow): boolean {
  if (typeof w.enabled === "boolean") return w.enabled;
  return (w.status ?? "").toLowerCase() !== "disabled" && (w.status ?? "").toLowerCase() !== "paused";
}

function stepCount(w: V4Workflow): number {
  if (Array.isArray(w.steps)) return w.steps.length;
  const def = w.definition?.steps;
  return Array.isArray(def) ? def.length : 0;
}

function CreateWorkflowDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [trigger, setTrigger] = useState("");
  const [stepsJson, setStepsJson] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: () => {
      let steps: unknown[] | undefined;
      if (stepsJson.trim()) {
        const parsed = JSON.parse(stepsJson);
        if (!Array.isArray(parsed)) throw new Error("Steps must be a JSON array");
        steps = parsed;
      }
      return v4Api.createWorkflow({
        name: name.trim(),
        description: description.trim() || undefined,
        trigger: trigger.trim() || undefined,
        steps,
        enabled: true,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["v4-workflows"] });
      onClose();
      toast("Workflow created", "info");
    },
    onError: (e) => {
      if (e instanceof SyntaxError) setJsonError("Invalid JSON in steps");
      else setJsonError(null);
    },
  });
  return (
    <Dialog title="New workflow" onClose={onClose} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); setJsonError(null); m.mutate(); }}>
        <ErrorBox error={m.error} />
        {jsonError && <div className="alert error" role="alert">{jsonError}</div>}
        <Field label="Name"><input className="input" autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Weekly competitor digest" /></Field>
        <Field label="Description"><input className="input" value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Trigger" hint="e.g. schedule:daily, manual, webhook"><input className="input" value={trigger} onChange={(e) => setTrigger(e.target.value)} placeholder="manual" /></Field>
        <Field label="Steps (JSON array, optional)" hint='e.g. [{"kind":"search","query":"…"},{"kind":"report"}]'>
          <textarea className="input" rows={5} value={stepsJson} onChange={(e) => setStepsJson(e.target.value)} placeholder='[{"kind":"search","query":"…"}]' style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 12 }} />
        </Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!name.trim() || m.isPending}>Create workflow</button>
        </div>
      </form>
    </Dialog>
  );
}

function RunRow({ r }: { r: V4WorkflowRun }) {
  const status = (r.status ?? "unknown").toLowerCase();
  const cls = status === "succeeded" || status === "completed" || status === "done" ? "ok" : status === "failed" || status === "error" ? "danger" : status === "running" ? "accent" : "";
  return (
    <tr>
      <td className="small"><code>{(r.run_id ?? r.id ?? "—").slice(0, 10)}</code></td>
      <td className="small muted">{r.workflow_id ? <code>{r.workflow_id.slice(0, 10)}</code> : "—"}</td>
      <td><span className={`badge ${cls}`}>{status}</span></td>
      <td className="small muted">{r.trigger ?? "—"}</td>
      <td className="small muted">{r.started_at ?? r.created_at ? fmtDate((r.started_at ?? r.created_at) as string) : "—"}</td>
      <td className="small muted">{r.finished_at ? fmtDate(r.finished_at) : "—"}</td>
    </tr>
  );
}

export default function Workflows() {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const [creating, setCreating] = useState(false);

  const workflowsQ = useQuery({
    queryKey: ["v4-workflows"],
    queryFn: () => v4Api.listWorkflows(),
    enabled: health.available,
    retry: false,
    refetchInterval: 30_000,
  });
  const runsQ = useQuery({
    queryKey: ["v4-workflow-runs"],
    queryFn: () => v4Api.listWorkflowRuns({ limit: 100 }),
    enabled: health.available,
    retry: false,
  });

  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["v4-workflows"] });
      qc.invalidateQueries({ queryKey: ["v4-workflow-runs"] });
      toast("Workflow updated", "info");
    },
    onError: (e) => toast(isV4Unavailable(e) ? "Workflow endpoint unavailable" : (e instanceof Error ? e.message : "Action failed"), "error"),
  });

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Workflows</h1></div>
        <Empty title="V4 workflows unavailable" icon={<Workflow size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const workflows = workflowsQ.data ?? [];
  const runs = runsQ.data ?? [];
  const unavailable = isV4Unavailable(workflowsQ.error) || isV4Unavailable(runsQ.error);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Workflows</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>Automation recipes — scheduled or manual runs with full history.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} /> New workflow</button>
      </div>

      {unavailable ? (
        <Empty title="Workflow endpoints unavailable" icon={<Workflow size={28} />}>
          The /api/v4/workflows surface is not mounted on this server.
        </Empty>
      ) : (
        <>
          <div className="card">
            <h2 className="card-title"><GitBranch size={15} style={{ verticalAlign: -2 }} /> Workflows ({workflows.length})</h2>
            {workflowsQ.isLoading ? <SkeletonRows n={3} /> : workflows.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No workflows yet — create one to automate recurring work.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Name</th><th>Trigger</th><th>Steps</th><th>Status</th><th>Updated</th><th></th></tr>
                  </thead>
                  <tbody>
                    {workflows.map((w) => {
                      const id = wfId(w);
                      const enabled = wfEnabled(w);
                      return (
                        <tr key={id}>
                          <td>
                            <div className="small" style={{ fontWeight: 600 }}>{wfName(w)}</div>
                            {w.description && <div className="xs muted" style={{ maxWidth: 320, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{w.description}</div>}
                          </td>
                          <td className="small muted">{w.trigger ?? "manual"}</td>
                          <td className="small muted">{stepCount(w)}</td>
                          <td><span className={`badge ${enabled ? "ok" : ""}`}>{enabled ? "enabled" : (w.status ?? "disabled")}</span></td>
                          <td className="small muted">{w.updated_at ? fmtDate(w.updated_at) : w.created_at ? fmtDate(w.created_at) : "—"}</td>
                          <td>
                            <div className="row" style={{ gap: 4, justifyContent: "flex-end" }}>
                              <button className="btn ghost sm" disabled={act.isPending}
                                onClick={() => act.mutate(() => v4Api.runWorkflow(id))}>
                                <Play size={13} /> Run
                              </button>
                              <button className="btn ghost sm" disabled={act.isPending}
                                onClick={() => act.mutate(() => v4Api.updateWorkflow(id, { enabled: !enabled, status: enabled ? "disabled" : "enabled" }))}>
                                {enabled ? "Disable" : "Enable"}
                              </button>
                              <button className="btn ghost sm" title="Delete" disabled={act.isPending}
                                onClick={() => { if (window.confirm(`Delete workflow "${wfName(w)}"?`)) act.mutate(() => v4Api.deleteWorkflow(id)); }}>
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

          <div className="card">
            <h2 className="card-title"><Play size={15} style={{ verticalAlign: -2 }} /> Run history ({runs.length})</h2>
            {runsQ.isLoading ? <SkeletonRows n={4} /> : runs.length === 0 ? (
              <p className="small muted" style={{ margin: 0 }}>No workflow runs recorded yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Run</th><th>Workflow</th><th>Status</th><th>Trigger</th><th>Started</th><th>Finished</th></tr>
                  </thead>
                  <tbody>
                    {runs.slice(0, 100).map((r, i) => <RunRow key={r.run_id ?? r.id ?? i} r={r} />)}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {creating && <CreateWorkflowDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
