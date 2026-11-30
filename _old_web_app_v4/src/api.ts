// Thin API client: same-origin cookies, CSRF header, admin key header, SSE parsing.

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

let csrfToken: string | null = null;
let adminKey: string | null = null; // memory only: never persisted
export const setCsrf = (t: string | null) => { csrfToken = t; };
export const setAdminKey = (k: string | null) => { adminKey = k; };
export const hasAdminKey = () => !!adminKey;
export const getCsrf = () => csrfToken;

function headers(json: boolean, admin: boolean): HeadersInit {
  const h: Record<string, string> = { "X-Rama-Client": "web" };
  if (json) h["Content-Type"] = "application/json";
  if (csrfToken) h["X-CSRF-Token"] = csrfToken;
  if (admin && adminKey) h["X-Rama-Admin-Key"] = adminKey;
  return h;
}

async function parseError(res: Response): Promise<ApiError> {
  let msg = res.statusText || `Request failed (${res.status})`;
  try {
    const body = await res.json();
    if (typeof body.detail === "string") msg = body.detail;
    else if (Array.isArray(body.detail)) msg = body.detail.map((d: { loc?: string[]; msg: string }) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`).join("; ");
  } catch { /* not json */ }
  return new ApiError(res.status, msg);
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; admin?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    credentials: "same-origin",
    headers: headers(opts.body !== undefined, !!opts.admin),
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  });
  if (!res.ok) {
    const err = await parseError(res);
    try { const { track } = await import("./telemetry"); track("api", "api_error", `${opts.method ?? "GET"} ${path} → ${res.status}: ${err.message}`); } catch { /* ignore */ }
    throw err;
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export async function upload<T = unknown>(path: string, file: File): Promise<T> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: headers(false, false), body: fd });
  if (!res.ok) throw await parseError(res);
  return res.json();
}

export type StreamEvent =
  | { type: "start"; request_id: string; conversation_id: string | null }
  | { type: "plan"; plan: Record<string, unknown> }
  | { type: "sources"; records: Source[]; retrieval: Record<string, unknown> }
  | { type: "token"; text: string }
  | { type: "error"; error: string }
  | ({ type: "done" } & DoneEvent)
  | { type: "saved"; conversation_id?: string; title?: string; error?: string };

export async function streamChat(body: unknown, onEvent: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch("/api/chat/stream", {
    method: "POST", credentials: "same-origin", headers: headers(true, false), body: JSON.stringify(body), signal,
  });
  if (!res.ok || !res.body) throw await parseError(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block.split("\n").filter((l) => l.startsWith("data: ")).map((l) => l.slice(6)).join("\n");
      if (data) onEvent(JSON.parse(data));
    }
  }
}

// ---- shared types ----
export interface User {
  user_id: string; username: string; email?: string; phone?: string; is_admin: boolean;
  verification_required: boolean; account_status: string; created_at: string;
  first_name?: string; last_name?: string;
}
export interface Source {
  cite_id: string; record_id?: string; document_id?: string; document_name?: string; collection_id?: string;
  page?: number | null; heading?: string | null; question?: string | null; relevance?: number; text: string; source_type?: string;
}
export interface DoneEvent {
  answer: string; cancelled: boolean; error: string | null; citations: string[]; invalid_citations: string[];
  evaluation: Record<string, unknown>; tags: string[]; follow_ups: string[]; model?: string; execution_mode?: string;
  timings: { retrieval_ms: number; generation_ms: number; total_ms: number }; word_count: number;
  telemetry?: Telemetry;
  sydney?: import("./components/sydney/types").SydneyChatBlock | null;
}
export interface Telemetry {
  engine?: string | null; model?: string | null; stop_reason?: string | null;
  ttft_ms?: number | null; stage_ms?: Record<string, number>;
  est_prompt_tokens?: number; est_output_tokens?: number;
  ctx_used?: number; ctx_length?: number | null; ctx_pct?: number | null;
  tok_s?: number | null; uniq_ratio?: number | null; top_sim?: number | null;
  grounded?: string; conf?: number | null; ppl?: number | null;
  sentiment?: string | null; revisions?: number; peak_mem_mb?: number | null;
  retrieval?: string; records?: number; word_count?: number;
}
export interface Collection {
  collection_id: string; name: string; description: string; owner_id: string | null; scope: "personal" | "global";
  documents: number; chunks: number; created_at: number;
}
export interface Doc {
  document_id: string; collection_id: string; name: string; kind: string; bytes: number; status: string;
  error?: string | null; chunks?: number; sections?: number; created_at: number;
}
export interface ConversationEntry { id: string; title: string; updatedAt: number; pinned?: boolean; folder?: string }
export interface Message { role: "user" | "assistant" | "error"; text: string; question?: string; createdAt?: number; data?: Record<string, unknown> }
