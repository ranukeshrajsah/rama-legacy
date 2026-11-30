// V4 Missions — list / create / detail (plan view + lifecycle transitions).
// Gated by /api/v4/health (see App.tsx V4Route). All calls degrade to an
// "unavailable" empty state when the backend surface is not mounted.

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle2, ListChecks, Play, Plus, RefreshCw, Rocket, XCircle } from "lucide-react";
import { isV4Unavailable, useV4Health, v4Api, type V4Mission, type V4MissionPlanStep } from "../lib/v4Api";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, relTime, useToast } from "../ui";

function statusBadge(status?: string) {
  const cls =
    status === "done" ? "ok"
    : status === "running" ? "accent"
    : status === "awaiting_approval" ? "warn"
    : status === "cancelled" ? "danger"
    : "";
  return <span className={`badge ${cls}`}>{status ?? "unknown"}</span>;
}

function planSteps(m: V4Mission): V4MissionPlanStep[] {
  const plan = (m.plan ?? m.plan_json ?? null) as { steps?: unknown } | null;
  const raw = plan?.steps;
  return Array.isArray(raw) ? (raw as V4MissionPlanStep[]) : [];
}

function MissionRow({ m }: { m: V4Mission }) {
  const id = m.mission_id ?? m.id ?? "";
  return (
    <Link to={`/missions/${id}`} className="row between" style={{ padding: "10px 4px", borderTop: "1px solid var(--border)", textDecoration: "none", color: "inherit" }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 600 }}>{m.title}</div>
        {m.goal && <div className="small muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "52ch" }}>{m.goal}</div>}
      </div>
      <div className="row" style={{ gap: 8, flex: "none" }}>
        {statusBadge(m.status)}
        <span className="small muted">{m.updated_at ? relTime(new Date(m.updated_at).getTime()) : ""}</span>
      </div>
    </Link>
  );
}

function CreateMissionDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const m = useMutation({
    mutationFn: () => v4Api.createMission({ title: title.trim(), goal: goal.trim() }),
    onSuccess: (mission) => {
      qc.invalidateQueries({ queryKey: ["v4-missions"] });
      onClose();
      const id = mission.mission_id ?? mission.id;
      if (id) navigate(`/missions/${id}`);
      else toast("Mission created", "info");
    },
  });
  return (
    <Dialog title="New mission" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (title.trim() && goal.trim()) m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="Title"><input className="input" autoFocus required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Goal"><textarea className="input" required rows={4} maxLength={10000} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="What should this mission accomplish?" /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!title.trim() || !goal.trim() || m.isPending}>Create mission</button>
        </div>
      </form>
    </Dialog>
  );
}

function MissionDetail({ id }: { id: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const health = useV4Health();
  const missionQ = useQuery({
    queryKey: ["v4-mission", id],
    queryFn: () => v4Api.getMission(id),
    enabled: health.available,
    retry: false,
  });
  const eventsQ = useQuery({
    queryKey: ["v4-mission-events", id],
    queryFn: () => v4Api.listEvents({ mission_id: id, limit: 50 }),
    enabled: health.available,
    retry: false,
  });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["v4-mission", id] });
    qc.invalidateQueries({ queryKey: ["v4-missions"] });
    qc.invalidateQueries({ queryKey: ["v4-mission-events", id] });
  };
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => { invalidate(); toast("Mission updated", "info"); },
    onError: (e) => toast(e instanceof Error ? e.message : "Action failed", "error"),
  });

  if (health.loading || missionQ.isLoading) return <div className="page"><SkeletonRows n={6} /></div>;
  const m = missionQ.data;
  if (!m) {
    return (
      <div className="page">
        <Link to="/missions" className="row" style={{ gap: 6, color: "var(--accent)" }}><ArrowLeft size={14} /> Missions</Link>
        <Empty title={isV4Unavailable(missionQ.error) || !health.available ? "V4 missions unavailable" : "Mission not found"}>
          {isV4Unavailable(missionQ.error) || !health.available
            ? "The /api/v4 surface is not enabled on this server."
            : missionQ.error instanceof Error ? missionQ.error.message : undefined}
        </Empty>
      </div>
    );
  }

  const status = m.status ?? "draft";
  const steps = planSteps(m);
  const plan = (m.plan ?? m.plan_json) as Record<string, unknown> | null | undefined;

  return (
    <div className="page">
      <Link to="/missions" className="row" style={{ gap: 6, color: "var(--accent)" }}><ArrowLeft size={14} /> Missions</Link>
      <div className="page-head">
        <div>
          <h1 style={{ margin: 0 }}>{m.title}</h1>
          <div className="row" style={{ gap: 8, marginTop: 6 }}>
            {statusBadge(status)}
            <span className="small muted">v{m.version ?? "?"} · updated {m.updated_at ? fmtDate(m.updated_at) : "—"}</span>
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {status === "awaiting_approval" && (
            <button className="btn primary sm" disabled={act.isPending}
              onClick={() => act.mutate(() => v4Api.approveMission(id).catch(() => v4Api.transitionMission(id, "running", m.version)))}>
              <CheckCircle2 size={14} /> Approve
            </button>
          )}
          {status === "planned" && (
            <button className="btn primary sm" disabled={act.isPending}
              onClick={() => act.mutate(() => v4Api.transitionMission(id, "awaiting_approval", m.version))}>
              <ListChecks size={14} /> Request approval
            </button>
          )}
          {status === "awaiting_approval" && (
            <button className="btn ghost sm" disabled={act.isPending}
              onClick={() => act.mutate(() => v4Api.transitionMission(id, "cancelled", m.version))}>
              <XCircle size={14} /> Reject
            </button>
          )}
          {["draft", "planned", "awaiting_approval"].includes(status) && (
            <button className="btn ghost sm" disabled={act.isPending}
              onClick={() => act.mutate(() => v4Api.planMission(id))}>
              <RefreshCw size={14} /> {plan ? "Re-plan" : "Generate plan"}
            </button>
          )}
          {["planned", "awaiting_approval", "running"].includes(status) && (
            <button className="btn primary sm" disabled={act.isPending}
              onClick={() => act.mutate(() => v4Api.transitionMission(id, "running", m.version))}>
              <Play size={14} /> Start
            </button>
          )}
          {["draft", "planned", "awaiting_approval", "running", "evidence", "report"].includes(status) && (
            <button className="btn ghost sm" disabled={act.isPending}
              onClick={() => { if (window.confirm("Cancel this mission?")) act.mutate(() => v4Api.transitionMission(id, "cancelled", m.version)); }}>
              <XCircle size={14} /> Cancel
            </button>
          )}
        </div>
      </div>

      {m.goal && <div className="card"><h2 className="card-title">Goal</h2><p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{m.goal}</p></div>}

      <div className="card">
        <h2 className="card-title"><Rocket size={15} style={{ verticalAlign: -2 }} /> Plan</h2>
        {steps.length ? (
          <ol style={{ margin: 0, paddingLeft: "1.4rem" }}>
            {steps.map((s, i) => (
              <li key={s.id ?? i} style={{ marginBottom: 6 }}>
                <b>{s.title ?? `Step ${i + 1}`}</b>
                {s.description && <div className="small muted">{s.description}</div>}
                {s.status && <span className="badge" style={{ marginLeft: 6 }}>{s.status}</span>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            {status === "draft" ? "No plan yet — generate one to see proposed steps." : "Plan details are not available yet."}
          </p>
        )}
        {plan && typeof plan.summary === "string" && plan.summary && (
          <p className="small muted" style={{ marginTop: 8 }}>{plan.summary}</p>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">Recent events</h2>
        {eventsQ.isLoading ? <SkeletonRows n={3} /> : (eventsQ.data ?? []).length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>No events recorded.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
            {(eventsQ.data ?? []).slice(0, 20).map((e, i) => (
              <li key={e.event_id ?? e.id ?? i} className="small" style={{ marginBottom: 4 }}>
                <code>{e.event_type ?? e.type ?? "event"}</code>
                <span className="muted"> · {e.occurred_at ?? e.created_at ? fmtDate((e.occurred_at ?? e.created_at) as string) : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function Missions() {
  const { missionId } = useParams();
  const health = useV4Health();
  const [creating, setCreating] = useState(false);
  const listQ = useQuery({
    queryKey: ["v4-missions"],
    queryFn: () => v4Api.listMissions({ limit: 100 }),
    enabled: health.available && !missionId,
    retry: false,
  });

  if (missionId) return <MissionDetail id={missionId} />;

  if (health.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!health.available) {
    return (
      <div className="page">
        <div className="page-head"><h1>Missions</h1></div>
        <Empty title="V4 missions unavailable" icon={<Rocket size={28} />}>
          The /api/v4 surface is not enabled on this server.
        </Empty>
      </div>
    );
  }

  const missions = listQ.data?.missions ?? [];
  return (
    <div className="page">
      <div className="page-head">
        <div><h1>Missions</h1><p className="muted small" style={{ margin: "4px 0 0" }}>Goal-driven research missions with planned steps, approvals and evidence.</p></div>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} /> New mission</button>
      </div>
      {listQ.isLoading ? <SkeletonRows n={6} /> : listQ.error ? (
        <Empty title="Could not load missions">{listQ.error instanceof Error ? listQ.error.message : "Unknown error"}</Empty>
      ) : missions.length === 0 ? (
        <Empty title="No missions yet" icon={<Rocket size={28} />}>Create a mission to plan and track a research goal.</Empty>
      ) : (
        <div className="card">
          <h2 className="card-title">All missions</h2>
          {missions.map((m) => <MissionRow key={m.mission_id ?? m.id} m={m} />)}
        </div>
      )}
      {creating && <CreateMissionDialog onClose={() => setCreating(false)} />}
    </div>
  );
}
