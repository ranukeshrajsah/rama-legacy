import { getCsrf } from "../api";
import type {
  SydneyConflict,
  SydneyCitationReport,
  SydneySource,
} from "../components/sydney/types";

const BASE = "/api/sydney";

export type ProjectScope = "mine" | "org" | "all";

export type Project = {
  project_id: string;
  title: string;
  description?: string;
  archived?: boolean;
  created_at?: string;
  updated_at?: string;
  chat_count?: number;
  document_count?: number;
  /** "private" (default) or "org" — org-visible projects are shared. */
  visibility?: "private" | "org" | string;
  org_id?: string | null;
  /** Present only if the backend resolves org names; UI falls back to orgs list. */
  org_name?: string | null;
  user_id?: string;
};

export type ProjectChatLink = {
  chat_id: string;
  added_at?: string;
};

export type DocumentStatus =
  | "uploaded"
  | "parsing"
  | "ready"
  | "failed"
  | "deleted";

export type ProjectDocument = {
  document_id: string;
  filename: string;
  title?: string;
  media_type?: string;
  size_bytes?: number;
  sha256?: string;
  status: DocumentStatus;
  page_count?: number | null;
  language?: string | null;
  created_at?: string;
  metadata?: Record<string, unknown>;
};

export type SydneyAnswer = {
  answer?: string;
  content?: string;
  sources?: SydneySource[];
  citation_report?: SydneyCitationReport;
  conflicts?: SydneyConflict[];
  conflict_pin?: string | null;
  shadow_source_ids?: string[];
  confidence?: "high" | "medium" | "low";
  uncertainty?: string[];
};

export type SummaryStyle = "executive" | "detailed" | "sectioned" | "critical";

export type ExportFormat = "md" | "pdf" | "docx";

export type ProjectStats = {
  document_count?: number; indexed_count?: number; chunk_count?: number;
  chat_count?: number; summary_count?: number; last_activity?: string | null;
};

export type StoredSummary = {
  summary_id?: string; document_id: string; kind: "summary" | "treaty_analysis";
  style?: string; content?: string; answer?: string; created_at?: string;
};

export class SydneyApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "SydneyApiError";
    this.status = status;
    this.detail = detail;
  }
}

function getCsrfToken(): string {
  return getCsrf() ?? "";
}

async function parseError(response: Response): Promise<string> {
  try {
    const payload = await response.json();
    if (typeof payload?.detail === "string") return payload.detail;
    if (payload?.detail) return JSON.stringify(payload.detail);
    return response.statusText || "Request failed";
  } catch {
    return response.statusText || "Request failed";
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers = new Headers(options.headers);

  if (method !== "GET" && method !== "HEAD") {
    headers.set("X-CSRF-Token", getCsrfToken());
  }

  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers,
    credentials: "same-origin",
  });

  if (!response.ok) {
    throw new SydneyApiError(response.status, await parseError(response));
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await response.json()) as T;
  }

  return (await response.text()) as unknown as T;
}

export const sydneyApi = {
  health: () => request<Record<string, unknown>>("/health"),

  metrics: () => request<Record<string, unknown>>("/metrics"),

  listProjects: (includeArchived = false, scope?: ProjectScope) => {
    const params = new URLSearchParams();
    if (includeArchived) params.set("include_archived", "1");
    if (scope && scope !== "mine") params.set("scope", scope);
    const qs = params.toString();
    return request<{ projects: Project[] }>(
      `/workspace/projects${qs ? `?${qs}` : ""}`,
    );
  },

  createProject: (input: { title: string; description?: string; org_id?: string; visibility?: "private" | "org" }) =>
    request<Project>("/workspace/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  getProject: (projectId: string) =>
    request<Project>(`/workspace/projects/${projectId}`),

  deleteProject: (projectId: string) =>
    request<{ deleted: boolean }>(`/workspace/projects/${projectId}`, {
      method: "DELETE",
    }),

  listProjectChats: (projectId: string) =>
    request<{ chats: ProjectChatLink[] }>(
      `/workspace/projects/${projectId}/chats`,
    ),

  addProjectChat: (projectId: string, chatId: string) =>
    request<ProjectChatLink>(
      `/workspace/projects/${projectId}/chats`,
      {
        method: "POST",
        body: JSON.stringify({ chat_id: chatId }),
      },
    ),

  listDocuments: (projectId: string) =>
    request<{ documents: ProjectDocument[] }>(
      `/workspace/projects/${projectId}/documents`,
    ),

  uploadDocument: (
    projectId: string,
    file: File,
    title: string,
    onProgress?: (percent: number) => void,
  ) =>
    new Promise<ProjectDocument>((resolve, reject) => {
      const form = new FormData();
      form.append("file", file);
      form.append("title", title);

      const xhr = new XMLHttpRequest();
      xhr.open(
        "POST",
        `${BASE}/workspace/projects/${projectId}/documents`,
      );
      xhr.setRequestHeader("X-CSRF-Token", getCsrfToken());
      xhr.withCredentials = true;

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as ProjectDocument);
          } catch {
            resolve({} as ProjectDocument);
          }
          return;
        }

        let detail = xhr.statusText || "Upload failed";
        try {
          const parsed = JSON.parse(xhr.responseText);
          detail = parsed?.detail ?? detail;
        } catch {
          // Keep default message.
        }
        reject(new SydneyApiError(xhr.status, detail));
      };

      xhr.onerror = () =>
        reject(new SydneyApiError(0, "Network error during upload"));

      xhr.send(form);
    }),

  indexDocument: (projectId: string, documentId: string) =>
    request<Record<string, unknown>>(
      `/workspace/projects/${projectId}/documents/${documentId}/index`,
      { method: "POST", body: JSON.stringify({}) },
    ),

  summarizeDocument: (
    documentId: string,
    input: { style: SummaryStyle; max_words: number },
  ) =>
    request<SydneyAnswer>(
      `/workspace/documents/${documentId}/summarize`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),

  treatyAnalysis: (documentId: string) =>
    request<SydneyAnswer>(
      `/workspace/documents/${documentId}/treaty-analysis`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),

  askProject: (
    projectId: string,
    input: {
      question: string;
      document_ids?: string[];
      conversation_context?: string;
    },
  ) =>
    request<SydneyAnswer>(
      `/workspace/projects/${projectId}/ask`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),

  exportChat: (chatId: string, format: ExportFormat) =>
    request<Record<string, unknown>>(
      `/workspace/chats/${chatId}/export`,
      {
        method: "POST",
        body: JSON.stringify({ format }),
      },
    ),

  readAloud: (input: { text: string; rate: number }) =>
    request<Record<string, unknown>>(
      "/workspace/speech/read-aloud",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),

  dictationSupport: () =>
    request<Record<string, unknown>>("/workspace/speech/dictation"),

  // ---- added in unified build (endpoints from the Sydney backend notes) ----
  projectStats: (projectId: string) =>
    request<ProjectStats>(`/workspace/projects/${projectId}/stats`),

  jobs: () => request<Record<string, unknown>>("/jobs"),

  renameProject: (projectId: string, input: { title?: string; description?: string }) =>
    request<Project>(`/workspace/projects/${projectId}`, { method: "PATCH", body: JSON.stringify(input) }),

  setProjectArchived: (projectId: string, archived: boolean) =>
    request<Project>(`/workspace/projects/${projectId}/archive`, { method: "POST", body: JSON.stringify({ archived }) }),

  getProjectNotes: (projectId: string) =>
    request<{ notes: string }>(`/workspace/projects/${projectId}/notes`),

  saveProjectNotes: (projectId: string, notes: string) =>
    request<{ notes: string }>(`/workspace/projects/${projectId}/notes`, { method: "PUT", body: JSON.stringify({ notes }) }),

  deleteDocument: (documentId: string) =>
    request<unknown>(`/workspace/documents/${documentId}`, { method: "DELETE" }),

  batchIndex: (projectId: string, documentIds: string[]) =>
    request<Record<string, unknown>>(`/workspace/projects/${projectId}/batch-index`, { method: "POST", body: JSON.stringify({ document_ids: documentIds }) }),

  listSummaries: (projectId: string) =>
    request<{ summaries: StoredSummary[] } | StoredSummary[]>(`/workspace/summaries?project_id=${encodeURIComponent(projectId)}`),

  forkChat: (chatId: string, uptoMessageId: string) =>
    request<{ conversation_id: string }>(`/workspace/chats/${chatId}/fork`, { method: "POST", body: JSON.stringify({ upto_message_id: uptoMessageId }) }),

  /** Downloads the project zip (manifest, chats, document metadata) as a Blob. */
  downloadProjectZip: async (projectId: string): Promise<Blob> => {
    const res = await fetch(`${BASE}/workspace/projects/${projectId}/export`, {
      method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": getCsrfToken() },
    });
    if (!res.ok) throw new SydneyApiError(res.status, await parseError(res));
    return res.blob();
  },

  // ---- B1-B8 unified endpoints ----
  getProjectCollections: (projectId: string) =>
    request<{ collection_ids: string[]; hidden?: number }>(`/workspace/projects/${projectId}/collections`),
  setProjectCollections: (projectId: string, collectionIds: string[]) =>
    request<{ collection_ids: string[]; hidden?: number }>(`/workspace/projects/${projectId}/collections`, { method: "PUT", body: JSON.stringify({ collection_ids: collectionIds }) }),
  chatProject: (chatId: string) =>
    request<{ project_id: string; title: string }>(`/workspace/chats/${chatId}/project`),
  sydneyConfig: () => request<{ flags: Record<string, boolean>; version: string }>("/config"),
  documentStatus: (documentId: string) =>
    request<{ stage: string; progress?: number; error?: string }>(`/workspace/documents/${documentId}/status`),
  cancelJob: (jobId: string) =>
    request<Record<string, unknown>>(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST", body: JSON.stringify({}) }),
  librarySummarize: (docId: string) =>
    request<SydneyAnswer>(`/workspace/library/documents/${docId}/summarize`, { method: "POST", body: JSON.stringify({ style: "executive", max_words: 500 }) }),
  libraryTreaty: (docId: string) =>
    request<SydneyAnswer>(`/workspace/library/documents/${docId}/treaty-analysis`, { method: "POST", body: JSON.stringify({}) }),

  // ---- B8: conflict pin (flag sydney_conflict_pins_v1) ----
  getConflictPin: (projectId: string) =>
    request<{ project_id: string; conflict_pin: string | null }>(
      `/workspace/projects/${projectId}/conflict-pin`,
    ),

  setConflictPin: (projectId: string, documentId: string | null) =>
    request<{ project_id: string; conflict_pin: string | null }>(
      `/workspace/projects/${projectId}/conflict-pin`,
      { method: "PUT", body: JSON.stringify({ document_id: documentId }) },
    ),

  /** Downloads a file produced by chat or project export, by its server name. */
  downloadExport: async (name: string): Promise<Blob> => {
    const res = await fetch(`${BASE}/workspace/exports/${encodeURIComponent(name)}`, { credentials: "same-origin" });
    if (!res.ok) throw new SydneyApiError(res.status, await parseError(res));
    return res.blob();
  },

  // ---- research canvas + project activity (flag: sydney_canvas_v1) ----
  getCanvas: (projectId: string) =>
    request<CanvasDocument>(`/workspace/projects/${projectId}/canvas`),

  /** Replaces the whole canvas document — callers send the full items array. */
  putCanvas: (projectId: string, items: CanvasItem[]) =>
    request<CanvasDocument>(`/workspace/projects/${projectId}/canvas`, {
      method: "PUT",
      body: JSON.stringify({ items }),
    }),

  addClaimEvidence: (
    projectId: string,
    claimId: string,
    input: { document_id?: string; note?: string },
  ) =>
    request<CanvasItem>(
      `/workspace/projects/${projectId}/canvas/claims/${encodeURIComponent(claimId)}/evidence`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  getProjectActivity: (projectId: string) =>
    request<{ events: CanvasActivityEvent[] }>(
      `/workspace/projects/${projectId}/activity`,
    ),

  // ---- research intelligence (flag: sydney_intel_v1; compare also needs sydney_summaries_v1) ----
  compareDocuments: (
    projectId: string,
    input: { document_ids?: string[]; aspect?: string },
  ) =>
    request<SydneyCompareResult>(`/workspace/projects/${projectId}/compare`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  projectTimeline: (
    projectId: string,
    input: { document_ids?: string[]; query?: string },
  ) =>
    request<SydneyTimelineResult>(`/workspace/projects/${projectId}/timeline`, {
      method: "POST",
      body: JSON.stringify(input),
    }),

  projectContradictions: (
    projectId: string,
    input: { document_ids?: string[] },
  ) =>
    request<SydneyContradictionsResult>(
      `/workspace/projects/${projectId}/contradictions`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  getFindings: (projectId: string) =>
    request<SydneyFindings>(`/workspace/projects/${projectId}/findings`),

  // ---- notifications (flag: sydney_notifications_v1) ----
  // Defensive: the backend may return a bare array, { notifications },
  // { items }, or { data } — normalizeNotifications() handles all of them.
  listNotifications: async (): Promise<SydneyNotifications> => {
    const raw = await request<unknown>("/notifications");
    return normalizeNotifications(raw);
  },

  markNotificationRead: (id: string) =>
    request<Record<string, unknown>>(
      `/notifications/${encodeURIComponent(id)}/read`,
      { method: "POST" },
    ),

  markAllNotificationsRead: () =>
    request<Record<string, unknown>>("/notifications/read-all", {
      method: "POST",
    }),

  // ---- organizations (flag: sydney_orgs_v1) ----
  listOrgs: () => request<{ orgs: SydneyOrg[] }>("/orgs"),

  createOrg: (input: { name: string }) =>
    request<SydneyOrg>("/orgs", {
      method: "POST",
      body: JSON.stringify(input),
    }),

  getOrg: (orgId: string) =>
    request<SydneyOrgDetail>(`/orgs/${encodeURIComponent(orgId)}`),

  renameOrg: (orgId: string, name: string) =>
    request<SydneyOrg>(`/orgs/${encodeURIComponent(orgId)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),

  deleteOrg: (orgId: string) =>
    request<Record<string, unknown>>(`/orgs/${encodeURIComponent(orgId)}`, {
      method: "DELETE",
    }),

  listOrgProjects: (orgId: string) =>
    request<{ org_id: string; projects: Project[] }>(
      `/orgs/${encodeURIComponent(orgId)}/projects`,
    ),

  addOrgMember: (orgId: string, input: { user_id: string; role?: string }) =>
    request<Record<string, unknown>>(
      `/orgs/${encodeURIComponent(orgId)}/members`,
      { method: "POST", body: JSON.stringify(input) },
    ),

  removeOrgMember: (orgId: string, userId: string) =>
    request<Record<string, unknown>>(
      `/orgs/${encodeURIComponent(orgId)}/members/${encodeURIComponent(userId)}`,
      { method: "DELETE" },
    ),
};

// ---- research canvas types (contract: GET/PUT .../canvas) ----
export type CanvasItemType =
  | "question"
  | "claim"
  | "evidence"
  | "note"
  | "task"
  | "deliverable";

export type CanvasItem = {
  id: string;
  type: CanvasItemType | string;
  text: string;
  refs?: string[];
  evidence_ids?: string[];
  status?: string;
  created_at?: string;
  updated_at?: string;
};

export type CanvasDocument = {
  items: CanvasItem[];
};

export type CanvasActivityEvent = {
  ts?: string;
  actor?: string;
  action?: string;
  detail?: string;
};

// ---- research intelligence types (flag: sydney_intel_v1) ----
export type IntelAspect = {
  name: string;
  per_doc: Record<string, string>;
  verdict?: string;
};

export type IntelSource = {
  document_id: string;
  filename?: string;
  chunks?: number;
};

export type SydneyCompareResult = {
  project_id?: string;
  aspect?: string | null;
  aspects?: IntelAspect[];
  sources?: IntelSource[];
  documents?: number;
  skipped?: string[];
  disclaimer?: string;
  raw_analysis?: string;
};

export type IntelEvent = {
  date?: string;
  year?: number | string;
  text?: string;
  document_id?: string;
  chunk_ref?: string;
};

export type SydneyTimelineResult = {
  project_id?: string;
  events?: IntelEvent[];
  count?: number;
  documents?: number;
  skipped?: string[];
  method?: string;
  note?: string;
};

export type IntelContradiction = {
  doc_a?: string;
  doc_b?: string;
  text_a?: string;
  text_b?: string;
  reason?: string;
  shared_terms?: string[];
  severity?: string;
};

export type SydneyContradictionsResult = {
  project_id?: string;
  pairs?: IntelContradiction[];
  count?: number;
  documents?: number;
  skipped?: string[];
  method?: string;
  note?: string;
};

export type SydneyFindingClaim = {
  id?: string;
  text?: string;
  status?: string;
  evidence_count?: number;
  stale?: boolean;
  refs?: string[];
  evidence?: { document_id?: string; chunk_id?: string; note?: string }[];
  updated_at?: string;
};

export type SydneyFindings = {
  project_id?: string;
  claims?: SydneyFindingClaim[];
  claim_count?: number;
  stale_claims?: number;
  unevidenced_claims?: number;
  contradictions?: IntelContradiction[];
  contradiction_count?: number;
  canvas_updated_at?: string;
};

// ---- notifications (flag: sydney_notifications_v1) ----
// The backend contract is still settling, so every field is optional and
// listNotifications() normalizes the common response shapes.
export type SydneyNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  created_at?: string;
};

// ---- organizations (flag: sydney_orgs_v1) ----
export type OrgRole = "owner" | "admin" | "member" | string;

export type SydneyOrg = {
  org_id: string;
  name: string;
  owner_id?: string;
  created_at?: string;
  role?: string;      // role as stored (create response)
  my_role?: string;   // caller's role on list/get responses
};

export type OrgMember = {
  user_id: string;
  username?: string | null;
  role?: string;
  added_at?: string;
};

export type SydneyOrgDetail = SydneyOrg & {
  members?: OrgMember[];
};

export type SydneyNotifications = {
  notifications: SydneyNotification[];
  unread_count: number;
};

function pickField<T>(obj: Record<string, unknown>, ...keys: string[]): T | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (value !== undefined && value !== null && value !== "") return value as T;
  }
  return undefined;
}

function asObjectList(raw: unknown): Record<string, unknown>[] {
  const list = Array.isArray(raw)
    ? raw
    : pickField<unknown>(
        (raw ?? {}) as Record<string, unknown>,
        "notifications",
        "items",
        "data",
        "results",
      );
  if (!Array.isArray(list)) return [];
  return list.filter(
    (n): n is Record<string, unknown> =>
      typeof n === "object" && n !== null && !Array.isArray(n),
  );
}

export function normalizeNotifications(raw: unknown): SydneyNotifications {
  const notifications = asObjectList(raw)
    .map((n) => {
      const id = pickField<unknown>(n, "id", "notification_id", "notificationId", "key", "uid");
      const readFlag = pickField<unknown>(n, "read", "is_read", "isRead", "unread");
      // Some backends send "unread" instead of "read".
      const read =
        pickField<string>(n, "read", "is_read", "isRead") !== undefined
          ? readFlag === true || readFlag === 1 || readFlag === "true" || readFlag === "1" || readFlag === "yes"
          : !(readFlag === true || readFlag === 1 || readFlag === "true" || readFlag === "1" || readFlag === "yes");
      const created = pickField<unknown>(
        n,
        "created_at",
        "createdAt",
        "timestamp",
        "ts",
        "date",
      );
      return {
        id: id == null ? "" : String(id),
        kind: pickField<string>(n, "kind", "type", "category", "severity") ?? "info",
        title: pickField<string>(n, "title", "subject", "heading", "name") ?? "",
        body:
          pickField<string>(n, "body", "message", "text", "content", "description", "summary") ?? "",
        link: pickField<string>(n, "link", "url", "href", "route", "path") ?? undefined,
        read,
        created_at: created == null ? undefined : String(created),
      } satisfies SydneyNotification;
    })
    .filter((n) => n.id !== "");

  const obj = (raw ?? {}) as Record<string, unknown>;
  const explicit = pickField<number>(
    obj,
    "unread_count",
    "unreadCount",
    "unread",
    "unread_notifications",
  );
  const unread_count =
    typeof explicit === "number" && Number.isFinite(explicit)
      ? Math.max(0, Math.floor(explicit))
      : notifications.filter((n) => !n.read).length;

  return { notifications, unread_count };
}

// ---- command center (Home page) additions ----
// GET /api/sydney/jobs is admin-only and flag-gated (sydney_jobs_v1); the
// status payload is { enabled, workers, running, jobs: [...] }.
export type SydneyJob = {
  job_id?: string;
  id?: string;
  kind?: string;
  type?: string;
  status?: string;
  stage?: string | null;
  progress?: number | null;
  attempts?: number;
  max_attempts?: number;
  cancel_requested?: boolean;
  created_at?: string | number;
  updated_at?: string | number;
  payload?: Record<string, unknown>;
};

export type SydneyJobsStatus = {
  enabled?: boolean;
  workers?: number;
  running?: boolean;
  queue_depth?: number;
  jobs?: SydneyJob[];
};

export const sydneyJobsApi = {
  /** Admin-only (require_admin + sydney_jobs_v1). Callers must gate on user.is_admin. */
  listJobs: () => request<SydneyJobsStatus>("/jobs"),
};

// Saved searches are a planned Sydney capability; the flag name is not fixed
// yet, so Home probes sydneyConfig() for any *saved*search* flag before
// calling this. Normalizes the common response shapes defensively.
export type SydneySavedSearch = {
  id: string;
  name: string;
  query: string;
  url?: string;
  created_at?: string;
};

export const sydneySearchesApi = {
  listSavedSearches: async (): Promise<{ searches: SydneySavedSearch[] }> => {
    const raw = await request<unknown>("/saved-searches");
    const obj = (raw ?? {}) as Record<string, unknown>;
    const list = Array.isArray(raw)
      ? raw
      : pickField<unknown>(obj, "searches", "items", "data", "results") ?? [];
    const arr = Array.isArray(list) ? list : [];
    const searches = arr
      .map((item): SydneySavedSearch | null => {
        const n = (item ?? {}) as Record<string, unknown>;
        const id = pickField<unknown>(n, "id", "search_id", "saved_search_id");
        const name = pickField<string>(n, "name", "title", "label");
        const query = pickField<string>(n, "query", "q", "text", "prompt", "question");
        if (id == null && !name && !query) return null;
        return {
          id: id == null ? `${name ?? query ?? "search"}` : String(id),
          name: name ?? query ?? "Saved search",
          query: query ?? name ?? "",
          url: pickField<string>(n, "url", "link", "href") ?? undefined,
          created_at: pickField<unknown>(n, "created_at", "createdAt", "ts") != null
            ? String(pickField<unknown>(n, "created_at", "createdAt", "ts"))
            : undefined,
        } satisfies SydneySavedSearch;
      })
      .filter((s): s is SydneySavedSearch => s !== null);
    return { searches };
  },
};
