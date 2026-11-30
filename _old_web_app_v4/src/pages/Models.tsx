import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Cpu, Play, Save, Star, Trash2 } from "lucide-react";
import { api } from "../api";
import { ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";

interface Status {
  backend: string; model: string; loaded: boolean; base_url?: string; embedding_model?: string; note?: string;
  profile?: { backend: string; config: Record<string, unknown> } | null; last_error?: string | null; loaded_at?: number | null; embeddings: boolean;
  queue: { active: number; waiting: number; concurrency: number }; backend_types?: string[]; allowed_hosts?: string[];
}
interface Profile { profile_id: string; name: string; backend: string; config: Record<string, unknown>; is_default: boolean; created_at: number }

const BACKENDS: Record<string, { label: string; desc: string; fields: string[]; defaults: Record<string, string> }> = {
  ollama: { label: "Ollama", desc: "Local or LAN Ollama server. Recommended for Mac, Windows and Linux.", fields: ["base_url", "model", "embedding_model", "context_length"], defaults: { base_url: "http://127.0.0.1:11434", model: "llama3.1:8b", embedding_model: "nomic-embed-text" } },
  openai: { label: "OpenAI-compatible", desc: "Any /v1 server: vLLM, LM Studio, llama.cpp server, or a hosted API.", fields: ["base_url", "model", "api_key", "embedding_model", "context_length"], defaults: { base_url: "http://127.0.0.1:1234/v1", model: "" } },
  llamacpp: { label: "llama.cpp (GGUF)", desc: "Loads a GGUF file in-process. Needs the llama-cpp-python extra.", fields: ["path", "context_length"], defaults: { path: "" } },
  transformers: { label: "Transformers", desc: "Hugging Face model directory. Needs torch and transformers.", fields: ["path", "context_length"], defaults: { path: "" } },
  rama: { label: "Rama SLM", desc: "Your legacy Rama checkpoint (requires the rama_slm package).", fields: ["path"], defaults: { path: "" } },
  daemon: { label: "Rama Daemon", desc: "Shared runtime daemon — one model serving the platform, RCS, CLI and monitor.", fields: [], defaults: {} },
  echo: { label: "Echo (test)", desc: "Deterministic development backend. No model required.", fields: [], defaults: {} },
};
const LABELS: Record<string, string> = { base_url: "Server URL", model: "Model name", embedding_model: "Embedding model", context_length: "Context length", api_key: "API key", path: "Model path" };

export default function ModelsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const status = useQuery({ queryKey: ["model-status"], queryFn: () => api<Status>("/api/models/status"), refetchInterval: 5000 });
  const profiles = useQuery({ queryKey: ["profiles"], queryFn: () => api<Profile[]>("/api/models/profiles") });
  const [backend, setBackend] = useState("ollama");
  const [config, setConfig] = useState<Record<string, string>>(BACKENDS.ollama.defaults);
  const [saveAs, setSaveAs] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [test, setTest] = useState<Record<string, unknown> | null>(null);

  const refresh = () => { qc.invalidateQueries({ queryKey: ["model-status"] }); qc.invalidateQueries({ queryKey: ["profiles"] }); };
  const cleanConfig = () => Object.fromEntries(Object.entries(config).filter(([, v]) => v !== "").map(([k, v]) => [k, k === "context_length" ? Number(v) : v]));
  const activate = useMutation({
    mutationFn: () => api<Status>("/api/models/activate", { body: { backend, config: cleanConfig(), save_as: saveAs || null, make_default: makeDefault } }),
    onSuccess: (s) => { toast(`Now serving ${s.model}`); refresh(); },
  });
  const runTest = useMutation({ mutationFn: () => api<Record<string, unknown>>("/api/models/test", { method: "POST" }), onSuccess: setTest });
  const useEmbedder = useMutation({
    mutationFn: (off: boolean) => api("/api/models/embedder", { body: off ? { backend: null } : { backend, config: cleanConfig() } }),
    onSuccess: () => { toast("Embedder updated"); refresh(); }, onError: (e: Error) => toast(e.message, "error"),
  });
  const activateProfile = useMutation({
    mutationFn: (id: string) => api<Status>(`/api/models/profiles/${id}/activate`, { method: "POST" }),
    onSuccess: (s) => { toast(`Now serving ${s.model}`); refresh(); }, onError: (e: Error) => toast(e.message, "error"),
  });
  const delProfile = useMutation({ mutationFn: (id: string) => api(`/api/models/profiles/${id}`, { method: "DELETE" }), onSuccess: refresh });
  const daemonConnect = useMutation({
    mutationFn: () => api<Status>("/api/models/daemon/connect", { body: {} }), onSuccess: refresh });
  const daemonDisconnect = useMutation({
    mutationFn: () => api<Status>("/api/models/daemon/disconnect", { method: "POST" }), onSuccess: refresh });

  const s = status.data;
  const spec = BACKENDS[backend];
  return (
    <div className="page">
      <div className="page-head">
        <div><h1 className="page-title">Models</h1><p className="page-sub">Choose the language model this server uses for every user and API client.</p></div>
      </div>

      {status.isLoading ? <SkeletonRows /> : s && (
        <div className="grid grid-4" style={{ marginBottom: "var(--space-6)" }}>
          <div className="card kpi"><span className="kpi-label">Active backend</span><span className="kpi-value" style={{ fontSize: "var(--text-lg)" }}>{BACKENDS[s.backend]?.label ?? s.backend}</span><span className="xs muted truncate">{s.base_url ?? s.note ?? ""}</span></div>
          <div className="card kpi"><span className="kpi-label">Model</span><span className="kpi-value mono truncate" style={{ fontSize: "var(--text-base)" }} title={s.model}>{s.model}</span><span className="xs muted">{s.loaded_at ? `Since ${fmtDate(s.loaded_at)}` : ""}</span></div>
          <div className="card kpi"><span className="kpi-label">Generation queue</span><span className="kpi-value tnum">{s.queue.active}/{s.queue.concurrency}</span><span className="xs muted">{s.queue.waiting} waiting</span></div>
          <div className="card kpi"><span className="kpi-label">Semantic search</span><span className="kpi-value" style={{ fontSize: "var(--text-lg)" }}>{s.embeddings ? "On" : "Keyword only"}</span><span className="xs muted">{s.embedding_model ?? (s.embeddings ? "Embedder active" : "Add an embedding model")}</span></div>
        </div>
      )}
      {s?.last_error && <div className="alert error" style={{ marginBottom: "var(--space-4)" }}>{s.backend === "echo" ? "The configured model could not be loaded, so the server fell back to the echo test backend. " : "Last error: "}{s.last_error}</div>}

      <div className="card" style={{ marginBottom: "var(--space-6)" }}>
        <div className="row between wrap" style={{ gap: 12 }}>
          <div>
            <h2 className="card-title" style={{ marginBottom: 4 }}><Cpu size={16} />Rama Daemon</h2>
            <p className="small muted" style={{ margin: 0 }}>
              {s?.backend === "daemon"
                ? "Connected — generation runs on the shared runtime daemon."
                : "Connect to use the shared runtime daemon's loaded model. Disconnect returns to an empty engine slot."}
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            {s?.backend === "daemon" ? (
              <button className="btn ghost" onClick={() => daemonDisconnect.mutate()} disabled={daemonDisconnect.isPending}>
                {daemonDisconnect.isPending ? "Disconnecting…" : "Disconnect"}
              </button>
            ) : (
              <button className="btn primary" onClick={() => daemonConnect.mutate()} disabled={daemonConnect.isPending}>
                {daemonConnect.isPending ? "Connecting…" : "Connect to Rama"}
              </button>
            )}
          </div>
        </div>
        {(daemonConnect.error || daemonDisconnect.error) && (
          <div className="alert error" style={{ marginTop: 10 }}>
            {daemonConnect.error instanceof Error ? daemonConnect.error.message : daemonDisconnect.error instanceof Error ? daemonDisconnect.error.message : "Daemon action failed"}
          </div>
        )}
      </div>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="card stack">
          <h2 className="card-title"><Cpu size={16} />Connect a model</h2>
          <div className="tabs" role="tablist" style={{ flexWrap: "wrap" }}>
            {Object.entries(BACKENDS).map(([k, b]) => (
              <button key={k} role="tab" aria-selected={backend === k} className={`tab${backend === k ? " active" : ""}`} onClick={() => { setBackend(k); setConfig(b.defaults); setTest(null); }}>{b.label}</button>
            ))}
          </div>
          <p className="small muted" style={{ margin: 0 }}>{spec.desc}</p>
          <ErrorBox error={activate.error} />
          {spec.fields.map((f) => (
            <Field key={f} label={LABELS[f]} hint={f === "base_url" && s?.allowed_hosts ? `Allowed hosts: ${s.allowed_hosts.join(", ") || "loopback only"}` : f === "api_key" ? "Used for this session only; never saved to profiles." : undefined}>
              <input className={`input${f === "base_url" || f === "path" ? " mono" : ""}`} type={f === "api_key" ? "password" : f === "context_length" ? "number" : "text"} value={config[f] ?? ""} onChange={(e) => setConfig((c) => ({ ...c, [f]: e.target.value }))} autoComplete="off" />
            </Field>
          ))}
          <div className="grid grid-2">
            <Field label="Save as profile" hint="Optional"><input className="input" value={saveAs} onChange={(e) => setSaveAs(e.target.value)} placeholder="e.g. Office Ollama" /></Field>
            <label className="check" style={{ alignSelf: "end", paddingBottom: "var(--space-2)" }}><input type="checkbox" checked={makeDefault} disabled={!saveAs} onChange={(e) => setMakeDefault(e.target.checked)} />Load on startup</label>
          </div>
          <div className="row">
            <button className="btn primary" onClick={() => activate.mutate()} disabled={activate.isPending}>{saveAs ? <Save size={15} /> : <Play size={15} />}{activate.isPending ? "Connecting…" : "Activate"}</button>
            {(backend === "ollama" || backend === "openai") && <button className="btn ghost" onClick={() => useEmbedder.mutate(false)} disabled={useEmbedder.isPending}>Use for embeddings</button>}
            {s?.embeddings && <button className="btn ghost sm" onClick={() => useEmbedder.mutate(true)}>Disable embeddings</button>}
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <div className="row between"><h2 className="card-title"><Activity size={16} />Health check</h2><button className="btn sm" onClick={() => runTest.mutate()} disabled={runTest.isPending}>{runTest.isPending ? "Testing…" : "Test active model"}</button></div>
            {test ? (
              <div className={`alert ${test.ok ? "success" : "error"}`}>
                {test.ok ? "Model is reachable." : String(test.error ?? "Unreachable")}
                {Array.isArray(test.models) && <div className="xs" style={{ marginTop: 4 }}>Available: {(test.models as string[]).slice(0, 12).join(", ")}</div>}
              </div>
            ) : <p className="small muted" style={{ margin: 0 }}>Checks that the active backend responds.</p>}
          </div>
          <div className="card stack">
            <h2 className="card-title"><Star size={16} />Saved profiles</h2>
            {profiles.data?.length ? profiles.data.map((p) => (
              <div key={p.profile_id} className="row between" style={{ borderTop: "1px solid var(--border)", paddingTop: "var(--space-3)", flexWrap: "nowrap" }}>
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: "var(--space-2)" }}><b className="truncate">{p.name}</b>{p.is_default && <span className="badge accent">Startup</span>}</div>
                  <div className="xs muted mono truncate">{BACKENDS[p.backend]?.label ?? p.backend} · {String(p.config.model ?? p.config.path ?? "")}</div>
                </div>
                <div className="row" style={{ flexWrap: "nowrap" }}>
                  <button className="btn sm" onClick={() => activateProfile.mutate(p.profile_id)}>Activate</button>
                  <button className="btn ghost icon sm" aria-label={`Delete ${p.name}`} onClick={() => delProfile.mutate(p.profile_id)}><Trash2 size={13} /></button>
                </div>
              </div>
            )) : <p className="small muted" style={{ margin: 0 }}>Save a configuration to switch models in one click.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
