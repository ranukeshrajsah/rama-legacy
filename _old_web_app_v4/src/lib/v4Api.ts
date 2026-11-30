// Typed client for the /api/v4 surface (missions, approvals, events, memory,
// OWIS web search/fetch/sources/claims/monitors). The backend routers are
// rolling out behind feature flags, so every call degrades gracefully:
//   - `v4Health()` feature-detects the surface via GET /api/v4/health.
//   - `isV4Unavailable(err)` identifies 404/501 "flag off / not mounted".
//   - Pages must render an "unavailable" state instead of erroring.
//
// Contract sources:
//   docs/v4/packages/master_v4/06_API_AND_INTEGRATION/openapi-starter.yaml
//   docs/v4/packages/openweb_owis/04_DATA_CONTRACTS/*
//   rama_server/v4/contracts/{models,enums}.py, v4/owis/contracts.py

import { useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../api";

const BASE = "/api/v4";

// ---------------------------------------------------------------------------
// Shared / envelope types
// ---------------------------------------------------------------------------

export interface V4Health {
  ok?: boolean;
  available?: boolean;
  version?: string;
  flags?: Record<string, boolean>;
  [k: string]: unknown;
}

/** True when the error means "v4 surface not mounted / flag off". */
export function isV4Unavailable(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 501);
}

// ---------------------------------------------------------------------------
// Missions
// ---------------------------------------------------------------------------

export type MissionStatus =
  | "draft" | "planned" | "awaiting_approval" | "running"
  | "evidence" | "report" | "done" | "cancelled" | string;

export interface V4Mission {
  mission_id: string;
  id?: string;
  title: string;
  goal?: string;
  status: MissionStatus;
  version?: number;
  project_id?: string | null;
  plan?: V4MissionPlan | null;
  plan_json?: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string;
  [k: string]: unknown;
}

export interface V4MissionPlanStep {
  id?: string;
  title?: string;
  description?: string;
  kind?: string;
  status?: string;
  [k: string]: unknown;
}

export interface V4MissionPlan {
  plan_id?: string;
  steps?: V4MissionPlanStep[];
  summary?: string;
  [k: string]: unknown;
}

export interface V4MissionPage {
  missions?: V4Mission[];
  items?: V4Mission[];
  data?: V4Mission[];
  next_cursor?: string | null;
  cursor?: string | null;
  [k: string]: unknown;
}

function missionList(page: V4MissionPage | V4Mission[]): V4Mission[] {
  if (Array.isArray(page)) return page;
  return page.missions ?? page.items ?? page.data ?? [];
}

// ---------------------------------------------------------------------------
// Approvals
// ---------------------------------------------------------------------------

export interface V4Approval {
  approval_id: string;
  id?: string;
  kind?: string;
  action?: string;
  status?: string;
  mission_id?: string | null;
  requested_by?: string;
  created_at?: string;
  payload?: Record<string, unknown>;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface V4Event {
  event_id: string;
  id?: string;
  event_type?: string;
  type?: string;
  occurred_at?: string;
  created_at?: string;
  actor?: { id?: string; type?: string } | string;
  payload?: Record<string, unknown>;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

export interface V4MemoryItem {
  memory_id: string;
  id?: string;
  kind?: string;
  key?: string;
  content?: string;
  value?: string;
  scope?: string;
  created_at?: string;
  updated_at?: string;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// OWIS — web sources / search / fetch / claims / monitors
// ---------------------------------------------------------------------------

export type V4FetchStatus =
  | "metadata_only" | "fetched" | "partial" | "blocked" | "failed";

export type V4SourceType =
  | "webpage" | "news" | "feed" | "dataset" | "market_data"
  | "archive" | "scholarly" | "government" | "official" | "other" | string;

export interface V4RelatedSource {
  id: string;
  title: string;
  url: string;
  publisher?: string;
  domain?: string;
  snippet?: string;
  publishedAt?: string;
  published_at?: string | null;
  updatedAt?: string;
  updated_at?: string | null;
  retrievedAt?: string;
  retrieved_at?: string;
  sourceType?: V4SourceType;
  source_type?: V4SourceType;
  fetchStatus?: V4FetchStatus;
  fetch_status?: V4FetchStatus;
  content_status?: string;
  relevanceReasons?: string[];
  relevance_reasons?: string[];
  provider?: string;
  whyRelevant?: string;
  [k: string]: unknown;
}

export interface V4SearchResponse {
  search_id?: string;
  id?: string;
  searched_at?: string;
  searchedAt?: string;
  partial?: boolean;
  providers?: string[];
  results?: V4RelatedSource[];
  sources?: V4RelatedSource[];
  [k: string]: unknown;
}

export interface V4FetchResult {
  requested_url?: string;
  final_url?: string | null;
  status_code?: number | null;
  title?: string | null;
  extraction_status?: string;
  error?: { kind?: string; message?: string } | null;
  [k: string]: unknown;
}

export interface V4Claim {
  claim_id: string;
  id?: string;
  statement?: string;
  text?: string;
  validation_status?: string;
  status?: string;
  created_at?: string;
  [k: string]: unknown;
}

export interface V4Monitor {
  monitor_id: string;
  id?: string;
  name?: string;
  query?: string;
  url?: string;
  status?: string;
  enabled?: boolean;
  schedule?: string;
  last_run_at?: string | null;
  last_status?: string | null;
  created_at?: string;
  [k: string]: unknown;
}

export interface V4MonitorAlert {
  alert_id?: string;
  id?: string;
  monitor_id?: string;
  title?: string;
  message?: string;
  severity?: string;
  status?: string;
  url?: string;
  created_at?: string;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Research runs (deep-research pipeline)
// ---------------------------------------------------------------------------

export type V4ResearchMode = "quick" | "deep" | "exact" | "historical";

export type V4ResearchStatus =
  | "queued" | "running" | "awaiting_approval" | "succeeded"
  | "failed" | "cancelled" | string;

export interface V4ResearchStage {
  key?: string;
  id?: string;
  title?: string;
  name?: string;
  status?: string; // pending | running | done | failed | skipped
  detail?: string;
  started_at?: string;
  finished_at?: string;
  [k: string]: unknown;
}

export interface V4ResearchRun {
  run_id: string;
  id?: string;
  query?: string;
  question?: string;
  mode?: V4ResearchMode | string;
  status?: V4ResearchStatus;
  stages?: V4ResearchStage[];
  stage?: string;
  progress?: number;
  answer?: string;
  report?: string;
  summary?: string;
  sources?: V4RelatedSource[] | Record<string, unknown>[];
  claims?: V4Claim[] | Record<string, unknown>[];
  error?: string | null;
  created_at?: string;
  updated_at?: string;
  finished_at?: string | null;
  [k: string]: unknown;
}

export interface V4ResearchRunPage {
  runs?: V4ResearchRun[];
  items?: V4ResearchRun[];
  data?: V4ResearchRun[];
  [k: string]: unknown;
}

/** Canonical 15-stage OWIS research pipeline
 *  (docs/v4/packages/openweb_owis/05_RESEARCH_PIPELINE/END_TO_END_PIPELINE.md). */
export const RESEARCH_STAGES: readonly string[] = [
  "Intent classification",
  "Policy gate",
  "Query plan",
  "Provider execution",
  "Normalization",
  "Deduplication",
  "Selection",
  "Safe fetch",
  "Extraction",
  "Source assessment",
  "Evidence mapping",
  "Synthesis",
  "Validation",
  "Presentation",
  "Persistence",
];

// ---------------------------------------------------------------------------
// Knowledge graph
// ---------------------------------------------------------------------------

export interface V4GraphNode {
  id: string;
  label?: string;
  name?: string;
  type?: string;
  node_type?: string;
  kind?: string;
  workspace_id?: string;
  properties?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface V4GraphEdge {
  id?: string;
  source: string;
  target: string;
  label?: string;
  type?: string;
  edge_type?: string;
  weight?: number;
  [k: string]: unknown;
}

export interface V4Graph {
  nodes?: V4GraphNode[];
  edges?: V4GraphEdge[];
  links?: V4GraphEdge[];
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Memory decisions
// ---------------------------------------------------------------------------

export interface V4MemoryDecision {
  decision_id?: string;
  id?: string;
  memory_id?: string;
  decision?: string;
  status?: string;
  actor?: string;
  note?: string;
  created_at?: string;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Workflows / automation
// ---------------------------------------------------------------------------

export interface V4Workflow {
  workflow_id: string;
  id?: string;
  name?: string;
  title?: string;
  description?: string;
  trigger?: string;
  enabled?: boolean;
  status?: string;
  steps?: unknown[];
  definition?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  [k: string]: unknown;
}

export interface V4WorkflowRun {
  run_id?: string;
  id?: string;
  workflow_id?: string;
  status?: string;
  trigger?: string;
  started_at?: string;
  created_at?: string;
  finished_at?: string | null;
  error?: string | null;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export interface V4ReportFile {
  format?: string;
  path?: string;
  sha256?: string;
  bytes?: number;
  created_at?: string;
  [k: string]: unknown;
}

export interface V4Report {
  report_id?: string;
  id?: string;
  title?: string;
  name?: string;
  kind?: string;
  status?: string;
  format?: string;
  template?: string;
  files?: V4ReportFile[];
  mission_id?: string | null;
  research_id?: string | null;
  created_at?: string;
  updated_at?: string;
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface V4Analytics {
  totals?: Record<string, number>;
  missions?: Record<string, number>;
  searches?: Record<string, number>;
  sources?: Record<string, number>;
  claims?: Record<string, number>;
  monitors?: Record<string, number>;
  memory?: Record<string, number>;
  workflows?: Record<string, number>;
  reports?: Record<string, number>;
  series?: { label?: string; value?: number; [k: string]: unknown }[];
  [k: string]: unknown;
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export const v4Api = {
  // -- health / feature detection -----------------------------------------
  health: () => api<V4Health>(`${BASE}/health`),

  // -- missions ------------------------------------------------------------
  listMissions: (opts: { cursor?: string; limit?: number; status?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.limit) q.set("limit", String(opts.limit));
    if (opts.status) q.set("status", opts.status);
    const qs = q.toString();
    return api<V4MissionPage | V4Mission[]>(`${BASE}/missions${qs ? `?${qs}` : ""}`)
      .then((p) => ({ ...((Array.isArray(p) ? { missions: p } : p) as V4MissionPage), missions: missionList(p as V4MissionPage | V4Mission[]) }));
  },
  getMission: (id: string) => api<V4Mission>(`${BASE}/missions/${encodeURIComponent(id)}`),
  createMission: (body: { title: string; goal: string; project_id?: string; scope?: Record<string, unknown> }) =>
    api<V4Mission>(`${BASE}/missions`, { body }),
  updateMission: (id: string, body: Record<string, unknown>, version?: number) =>
    api<V4Mission>(`${BASE}/missions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: version != null ? { ...body, expected_version: version, version } : body,
    }),
  deleteMission: (id: string) =>
    api<void>(`${BASE}/missions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  planMission: (id: string) =>
    api<{ job_id?: string; status?: string } | V4MissionPlan>(`${BASE}/missions/${encodeURIComponent(id)}/plan`, { body: {} }),
  transitionMission: (id: string, toStatus: string, expectedVersion?: number) =>
    api<V4Mission>(`${BASE}/missions/${encodeURIComponent(id)}/transition`, {
      body: { to_status: toStatus, expected_version: expectedVersion },
    }),
  approveMission: (id: string) =>
    api<V4Mission>(`${BASE}/missions/${encodeURIComponent(id)}/transition`, { body: { to: "running" } }),
  missionSources: (id: string) =>
    api<{ sources?: V4RelatedSource[] } | V4RelatedSource[]>(`${BASE}/missions/${encodeURIComponent(id)}/sources`),
  saveMissionSource: (id: string, source: V4RelatedSource | Record<string, unknown>) =>
    api<unknown>(`${BASE}/missions/${encodeURIComponent(id)}/sources`, { body: source }),

  // -- approvals -----------------------------------------------------------
  listApprovals: (opts: { status?: string; cursor?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.status) q.set("status", opts.status);
    if (opts.cursor) q.set("cursor", opts.cursor);
    const qs = q.toString();
    return api<{ approvals?: V4Approval[]; items?: V4Approval[] } | V4Approval[]>(
      `${BASE}/approvals${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.approvals ?? p.items ?? [])));
  },
  decideApproval: (id: string, decision: "approved" | "rejected" | "approved_with_changes", note?: string, payloadHash?: string) =>
    api<V4Approval>(`${BASE}/approvals/${encodeURIComponent(id)}/decide`, {
      body: { decision, note, decision_payload_hash: payloadHash },
    }),

  // -- events --------------------------------------------------------------
  listEvents: (opts: { cursor?: string; limit?: number; mission_id?: string; type?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.limit) q.set("limit", String(opts.limit));
    if (opts.mission_id) q.set("mission_id", opts.mission_id);
    if (opts.type) q.set("type", opts.type);
    const qs = q.toString();
    return api<{ events?: V4Event[]; items?: V4Event[] } | V4Event[]>(
      `${BASE}/events${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.events ?? p.items ?? [])));
  },

  // -- memory --------------------------------------------------------------
  listMemory: () => api<{ items?: V4MemoryItem[]; memory?: V4MemoryItem[] } | V4MemoryItem[]>(`${BASE}/memory`)
    .then((p) => (Array.isArray(p) ? p : (p.items ?? p.memory ?? []))),
  createMemory: (body: { kind?: string; key?: string; content?: string; value?: string; scope?: string }) =>
    api<V4MemoryItem>(`${BASE}/memory`, { body }),
  updateMemory: (id: string, body: Record<string, unknown>) =>
    api<V4MemoryItem>(`${BASE}/memory/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteMemory: (id: string) =>
    api<void>(`${BASE}/memory/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // -- OWIS: web search / fetch --------------------------------------------
  // NOTE: the backend mounts these under /api/v4/web/* (routers/v4_owis.py).
  webSearch: (body: {
    query: string;
    mode?: "quick" | "deep" | "exact" | "historical";
    limit?: number;
    language?: string;
    region?: string;
    domains?: string[];
    excluded_domains?: string[];
    published_after?: string;
    published_before?: string;
    workspace_id?: string;
    mission_id?: string;
  }) => api<V4SearchResponse>(`${BASE}/web/search`, { body }),
  webFetch: (url: string, workspace_id?: string) =>
    api<V4FetchResult & { source_id?: string | null; workspace_id?: string }>(
      `${BASE}/web/fetch`, { body: { url, workspace_id } }),
  listWebSources: (opts: { cursor?: string; limit?: number; workspace_id?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.limit) q.set("limit", String(opts.limit));
    if (opts.workspace_id) q.set("workspace_id", opts.workspace_id);
    const qs = q.toString();
    return api<{ sources?: V4RelatedSource[]; items?: V4RelatedSource[] } | V4RelatedSource[]>(
      `${BASE}/web/sources${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.sources ?? p.items ?? [])));
  },
  getWebSource: (id: string) => api<V4RelatedSource>(`${BASE}/web/sources/${encodeURIComponent(id)}`),
  listSearches: (opts: { cursor?: string; limit?: number; workspace_id?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.limit) q.set("limit", String(opts.limit));
    if (opts.workspace_id) q.set("workspace_id", opts.workspace_id);
    const qs = q.toString();
    return api<{ searches?: V4SearchResponse[]; items?: V4SearchResponse[] } | V4SearchResponse[]>(
      `${BASE}/web/searches${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.searches ?? p.items ?? [])));
  },
  getSearch: (id: string) => api<V4SearchResponse>(`${BASE}/web/searches/${encodeURIComponent(id)}`),
  deleteSearch: (id: string) =>
    api<void>(`${BASE}/web/searches/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listClaims: (opts: { workspace_id?: string; status?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.workspace_id) q.set("workspace_id", opts.workspace_id);
    if (opts.status) q.set("status", opts.status);
    const qs = q.toString();
    return api<{ claims?: V4Claim[]; items?: V4Claim[] } | V4Claim[]>(
      `${BASE}/web/claims${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.claims ?? p.items ?? [])));
  },
  getClaim: (id: string) => api<V4Claim>(`${BASE}/web/claims/${encodeURIComponent(id)}`),
  createClaim: (body: { statement: string; source_ids?: string[]; mission_id?: string; workspace_id?: string }) =>
    api<V4Claim>(`${BASE}/web/claims`, { body }),
  validateClaim: (id: string) =>
    api<V4Claim>(`${BASE}/web/claims/${encodeURIComponent(id)}/validate`, { body: {} }),
  validateClaims: (body: { query?: string; claims?: string[]; workspace_id?: string }) =>
    api<unknown>(`${BASE}/web/validate`, { body }),

  // -- OWIS: monitors ------------------------------------------------------
  listMonitors: () => api<{ monitors?: V4Monitor[]; items?: V4Monitor[] } | V4Monitor[]>(`${BASE}/web/monitors`)
    .then((p) => (Array.isArray(p) ? p : (p.monitors ?? p.items ?? []))),
  createMonitor: (body: { name?: string; query?: string; url?: string; schedule?: string; enabled?: boolean; [k: string]: unknown }) =>
    api<V4Monitor>(`${BASE}/web/monitors`, { body }),
  updateMonitor: (id: string, body: Record<string, unknown>) =>
    api<V4Monitor>(`${BASE}/web/monitors/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteMonitor: (id: string) =>
    api<void>(`${BASE}/web/monitors/${encodeURIComponent(id)}`, { method: "DELETE" }),
  runMonitor: (id: string) =>
    api<{ run_id?: string; status?: string } | V4Monitor>(`${BASE}/web/monitors/${encodeURIComponent(id)}/run`, { body: {} }),
  listMonitorAlerts: (id: string) =>
    api<{ alerts?: V4MonitorAlert[]; items?: V4MonitorAlert[] } | V4MonitorAlert[]>(
      `${BASE}/web/monitors/${encodeURIComponent(id)}/alerts`,
    ).then((p) => (Array.isArray(p) ? p : (p.alerts ?? p.items ?? []))),
  listAlerts: (opts: { monitor_id?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.monitor_id) q.set("monitor_id", opts.monitor_id);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return api<{ alerts?: V4MonitorAlert[]; items?: V4MonitorAlert[] } | V4MonitorAlert[]>(
      `${BASE}/web/alerts${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.alerts ?? p.items ?? [])));
  },

  // -- Research runs ---------------------------------------------------------
  startResearch: (body: {
    query: string;
    mode?: V4ResearchMode;
    limit?: number;
    workspace_id?: string;
    project_id?: string;
    mission_id?: string;
    options?: Record<string, unknown>;
  }) => api<V4ResearchRun>(`${BASE}/research/runs`, { body }),
  listResearchRuns: (opts: { cursor?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return api<V4ResearchRunPage | V4ResearchRun[]>(`${BASE}/research/runs${qs ? `?${qs}` : ""}`)
      .then((p) => {
        if (Array.isArray(p)) return { runs: p };
        const page = p as V4ResearchRunPage;
        return { ...page, runs: page.runs ?? page.items ?? page.data ?? [] };
      });
  },
  getResearchRun: (id: string) => api<V4ResearchRun>(`${BASE}/research/runs/${encodeURIComponent(id)}`),
  cancelResearchRun: (id: string) =>
    api<V4ResearchRun>(`${BASE}/research/runs/${encodeURIComponent(id)}/cancel`, { body: {} }),

  // -- Knowledge graph -------------------------------------------------------
  queryGraph: (opts: { workspace_id?: string; project_id?: string; type?: string; q?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.workspace_id) q.set("workspace_id", opts.workspace_id);
    if (opts.project_id) q.set("project_id", opts.project_id);
    if (opts.type) q.set("type", opts.type);
    if (opts.q) q.set("q", opts.q);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return api<V4Graph>(`${BASE}/graph${qs ? `?${qs}` : ""}`);
  },

  // -- Memory: scoped listing + decisions ------------------------------------
  listMemoryScoped: (scope?: string) => {
    const q = scope ? `?scope=${encodeURIComponent(scope)}` : "";
    return api<{ items?: V4MemoryItem[]; memory?: V4MemoryItem[] } | V4MemoryItem[]>(`${BASE}/memory${q}`)
      .then((p) => (Array.isArray(p) ? p : (p.items ?? p.memory ?? [])));
  },
  listMemoryDecisions: (opts: { memory_id?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.memory_id) q.set("memory_id", opts.memory_id);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return api<{ decisions?: V4MemoryDecision[]; items?: V4MemoryDecision[] } | V4MemoryDecision[]>(
      `${BASE}/memory/decisions${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.decisions ?? p.items ?? [])));
  },
  decideMemory: (id: string, decision: "approved" | "rejected" | "approved_with_changes", note?: string) =>
    api<V4MemoryDecision>(`${BASE}/memory/decisions/${encodeURIComponent(id)}/transition`, {
      body: { to: decision === "rejected" ? "rejected" : "approved", rationale: note ?? "" },
    }),

  // -- Workflows / automation --------------------------------------------------
  listWorkflows: () => api<{ workflows?: V4Workflow[]; items?: V4Workflow[] } | V4Workflow[]>(`${BASE}/automation/workflows`)
    .then((p) => (Array.isArray(p) ? p : (p.workflows ?? p.items ?? []))),
  createWorkflow: (body: { name?: string; title?: string; description?: string; trigger?: string; enabled?: boolean; steps?: unknown[]; definition?: Record<string, unknown>; [k: string]: unknown }) =>
    api<V4Workflow>(`${BASE}/automation/workflows`, { body }),
  updateWorkflow: (id: string, body: Record<string, unknown>) =>
    api<V4Workflow>(`${BASE}/automation/workflows/${encodeURIComponent(id)}`, { method: "PATCH", body }),
  deleteWorkflow: (id: string) =>
    api<void>(`${BASE}/automation/workflows/${encodeURIComponent(id)}`, { method: "DELETE" }),
  runWorkflow: (id: string, body: Record<string, unknown> = {}) =>
    api<V4WorkflowRun | { run_id?: string; status?: string }>(`${BASE}/automation/workflows/${encodeURIComponent(id)}/run`, { body }),
  listWorkflowRuns: (opts: { workflow_id?: string; limit?: number } = {}) => {
    const q = new URLSearchParams();
    if (opts.workflow_id) q.set("workflow_id", opts.workflow_id);
    if (opts.limit) q.set("limit", String(opts.limit));
    const qs = q.toString();
    return api<{ runs?: V4WorkflowRun[]; items?: V4WorkflowRun[] } | V4WorkflowRun[]>(
      `${BASE}/automation/runs${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.runs ?? p.items ?? [])));
  },

  // -- Reports (document & publication studio: /api/v4/studio/reports*) --------
  // Contract: rama_server/v4/studio/routers.py + reports.py.
  listReports: (opts: { limit?: number; kind?: string; mission_id?: string; research_id?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.limit) q.set("limit", String(opts.limit));
    if (opts.kind) q.set("kind", opts.kind);
    if (opts.mission_id) q.set("mission_id", opts.mission_id);
    if (opts.research_id) q.set("research_id", opts.research_id);
    const qs = q.toString();
    return api<{ items?: V4Report[]; reports?: V4Report[] } | V4Report[]>(
      `${BASE}/studio/reports${qs ? `?${qs}` : ""}`,
    ).then((p) => (Array.isArray(p) ? p : (p.items ?? p.reports ?? [])));
  },
  createReport: (body: {
    title?: string;
    mission_id?: string;
    research_id?: string;
    research?: Record<string, unknown>;
    template?: string;
    formats?: string[];
    extra?: Record<string, unknown>;
    enqueue?: boolean;
  }) => api<V4Report & { report?: V4Report; files?: V4ReportFile[]; job?: unknown }>(
    `${BASE}/studio/reports`, { body }),
  getReport: (id: string) => api<V4Report>(`${BASE}/studio/reports/${encodeURIComponent(id)}`),
  deleteReport: (id: string) =>
    api<void>(`${BASE}/studio/reports/${encodeURIComponent(id)}`, { method: "DELETE" }),
  studioTemplates: () =>
    api<{ items?: { id?: string; name?: string; [k: string]: unknown }[]; evidence_standards?: unknown }>(
      `${BASE}/studio/templates`),
  /** Raw file download — returns the rendered artifact, not JSON. */
  downloadReport: async (id: string, fmt = "markdown"): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch(`${BASE}/studio/reports/${encodeURIComponent(id)}/files/${encodeURIComponent(fmt)}`, {
      credentials: "same-origin",
      headers: { "X-Rama-Client": "web" },
    });
    if (!res.ok) {
      let msg = res.statusText || `Download failed (${res.status})`;
      try {
        const body = await res.json();
        if (typeof body.detail === "string") msg = body.detail;
      } catch { /* binary body */ }
      throw new ApiError(res.status, msg);
    }
    const cd = res.headers.get("content-disposition") ?? "";
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    const filename = m ? decodeURIComponent(m[1]) : `report-${id.slice(0, 8)}.${fmt}`;
    return { blob: await res.blob(), filename };
  },

  // -- Analytics ----------------------------------------------------------------
  analytics: () => api<V4Analytics>(`${BASE}/analytics/summary`),
  analyticsSummary: () => api<V4Analytics>(`${BASE}/analytics/summary`),
};

// ---------------------------------------------------------------------------
// React hook — feature detection for /api/v4 (cached via react-query)
// ---------------------------------------------------------------------------

let healthInflight: Promise<V4Health | null> | null = null;

/** One-shot health probe; resolves null when the surface is absent. */
export function probeV4Health(): Promise<V4Health | null> {
  if (!healthInflight) {
    healthInflight = v4Api.health()
      .then((h) => (h && (h.ok !== false) ? h : null))
      .catch(() => null)
      .finally(() => { healthInflight = null; });
  }
  return healthInflight;
}

/** True while probing; afterwards `available` reflects /api/v4/health. */
export function useV4Health() {
  const q = useQuery({
    queryKey: ["v4-health"],
    queryFn: probeV4Health,
    staleTime: 60_000,
    retry: false,
  });
  const health = q.data ?? null;
  const available = !!health && health.available !== false && health.ok !== false;
  return { loading: q.isLoading, available, health };
}
