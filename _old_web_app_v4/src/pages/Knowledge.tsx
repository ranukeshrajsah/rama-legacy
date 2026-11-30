import { Fragment, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Eye, FileText, Folder, FolderPlus, Library, RefreshCw, Search, Trash2, Upload } from "lucide-react";
import { api, upload, type Collection, type Doc, type Source } from "../api";
import { DocDetailDialog } from "../components/knowledge/DocDetailDialog";
import { useSydneyFlags } from "../hooks/useSydneyFlags";
import { sydneyApi } from "../lib/sydneyApi";
import { useAuth } from "../auth";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtBytes, fmtDate, useToast } from "../ui";

function NewCollection({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Collection) => void }) {
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [scope, setScope] = useState("personal");
  const m = useMutation({
    mutationFn: () => api<Collection>("/api/knowledge/collections", { body: { name, description, scope } }),
    onSuccess: (c) => { onCreated(c); onClose(); },
  });
  return (
    <Dialog title="New collection" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="Name"><input className="input" autoFocus required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description" hint="Optional"><textarea className="textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {user?.is_admin && (
          <Field label="Visibility">
            <select className="select" value={scope} onChange={(e) => setScope(e.target.value)}>
              <option value="personal">Personal — only you</option>
              <option value="global">Shared — everyone on this server</option>
            </select>
          </Field>
        )}
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!name.trim() || m.isPending}>Create</button>
        </div>
      </form>
    </Dialog>
  );
}

function statusBadge(d: Doc) {
  if (d.status === "ready") return <span className="badge ok">Ready</span>;
  if (d.status === "processing") return <span className="badge warn"><span className="pulse" style={{ width: 6, height: 6 }} />Processing</span>;
  return <span className="badge danger" title={d.error ?? ""}>Failed</span>;
}

export default function KnowledgePage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [active, setActive] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [drag, setDrag] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Source[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [analysis, setAnalysis] = useState<{ title: string; text: string } | null>(null);
  const flags = useSydneyFlags();
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<"all" | "ready" | "processing" | "failed">("all");
  const [docFilter, setDocFilter] = useState("");
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [detailDoc, setDetailDoc] = useState<Doc | null>(null);

  // B4: library documents resolve through the knowledge store (own ACLs).
  async function runAnalysis(d: Doc, kind: "summary" | "treaty") {
    setBusyDoc(d.document_id);
    try {
      const r = kind === "summary"
        ? await sydneyApi.librarySummarize(d.document_id)
        : await sydneyApi.libraryTreaty(d.document_id);
      setAnalysis({ title: `${kind === "summary" ? "Summary" : "Treaty analysis"} · ${d.name}`, text: r.answer ?? r.content ?? "No result returned." });
    } catch (e) { toast((e as Error).message, "error"); }
    finally { setBusyDoc(null); }
  }

  const cols = useQuery({ queryKey: ["collections"], queryFn: () => api<Collection[]>("/api/knowledge/collections") });
  const formats = useQuery({ queryKey: ["formats"], queryFn: () => api<{ extensions: string[] }>("/api/knowledge/formats"), staleTime: Infinity });
  const current = cols.data?.find((c) => c.collection_id === active) ?? null;
  const canWrite = !!current && (current.scope === "personal" || !!user?.is_admin);
  const docs = useQuery({
    queryKey: ["docs", active], enabled: !!active,
    queryFn: () => api<Doc[]>(`/api/knowledge/collections/${active}/documents`),
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === "processing") ? 1500 : false),
  });

  useEffect(() => {
    if (!active && cols.data?.length) setActive(cols.data[0].collection_id);
  }, [cols.data, active]);

  // selection + filters are per-collection; reset when switching
  useEffect(() => { setSelected(new Set()); setDocFilter(""); setStatusFilter("all"); }, [active]);

  const prevProcessing = useRef(0);
  useEffect(() => {
    const n = docs.data?.filter((d) => d.status === "processing").length ?? 0;
    if (prevProcessing.current > 0 && n === 0) qc.invalidateQueries({ queryKey: ["collections"] });
    prevProcessing.current = n;
  }, [docs.data, qc]);

  async function onFiles(files: FileList | File[]) {
    if (!active) return;
    for (const f of Array.from(files)) {
      setUploading((u) => [...u, f.name]);
      try {
        await upload(`/api/knowledge/collections/${active}/documents`, f);
        qc.invalidateQueries({ queryKey: ["docs", active] });
      } catch (e) { toast(`${f.name}: ${(e as Error).message}`, "error"); }
      finally { setUploading((u) => u.filter((n) => n !== f.name)); }
    }
  }

  const delCol = useMutation({
    mutationFn: (id: string) => api(`/api/knowledge/collections/${id}`, { method: "DELETE" }),
    onSuccess: () => { setActive(null); qc.invalidateQueries({ queryKey: ["collections"] }); toast("Collection deleted"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const delDoc = useMutation({
    mutationFn: (id: string) => api(`/api/knowledge/documents/${id}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["docs", active] }); qc.invalidateQueries({ queryKey: ["collections"] }); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const delDocs = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => api(`/api/knowledge/documents/${id}`, { method: "DELETE" })));
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed) throw new Error(`${failed} of ${ids.length} documents could not be deleted.`);
      return ids.length;
    },
    onSuccess: (n) => { setSelected(new Set()); setBulkConfirm(false); qc.invalidateQueries({ queryKey: ["docs", active] }); qc.invalidateQueries({ queryKey: ["collections"] }); toast(`Deleted ${n} document${n === 1 ? "" : "s"}`); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const reindex = useMutation({
    mutationFn: () => api<{ embedded: number }>("/api/knowledge/reindex-embeddings", { method: "POST" }),
    onSuccess: (r) => toast(`Embedded ${r.embedded ?? 0} passages`),
    onError: (e: Error) => toast(e.message, "error"),
  });
  const search = useMutation({
    mutationFn: () => api<{ results: Source[] }>("/api/knowledge/search", { body: { query, collection_ids: active ? [active] : null, limit: 10 } }),
    onSuccess: (r) => setResults(r.results),
  });

  // client-side filters over the fetched document list (keeps DocTree intact)
  const allDocs = docs.data ?? [];
  const q = docFilter.trim().toLowerCase();
  const filteredDocs = allDocs.filter((d) =>
    (statusFilter === "all" || d.status === statusFilter) &&
    (!q || d.name.toLowerCase().includes(q)));
  const selectedDocs = allDocs.filter((d) => selected.has(d.document_id));
  const allFilteredSelected = filteredDocs.length > 0 && filteredDocs.every((d) => selected.has(d.document_id));
  const toggleDoc = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAllFiltered = () => setSelected((s) => {
    const n = new Set(s);
    if (allFilteredSelected) filteredDocs.forEach((d) => n.delete(d.document_id));
    else filteredDocs.forEach((d) => n.add(d.document_id));
    return n;
  });
  const statusCounts = allDocs.reduce<Record<string, number>>((acc, d) => { acc[d.status] = (acc[d.status] ?? 0) + 1; return acc; }, {});

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Knowledge</h1>
          <p className="page-sub">Collections of documents Rama searches and cites when answering.</p>
        </div>
        <div className="row">
          {user?.is_admin && <button className="btn ghost" onClick={() => reindex.mutate()} disabled={reindex.isPending}><RefreshCw size={15} />Rebuild embeddings</button>}
          <button className="btn primary" onClick={() => setCreating(true)}><FolderPlus size={16} />New collection</button>
        </div>
      </div>

      {cols.isLoading ? <SkeletonRows /> : cols.error ? (
        <div className="stack" style={{ maxWidth: 560 }}>
          <ErrorBox error={cols.error} />
          <div><button className="btn sm" onClick={() => cols.refetch()}>Try again</button></div>
        </div>
      ) : !cols.data?.length ? (
        <Empty icon={<Library size={28} />} title="No collections yet">Create a collection, then drop in PDFs, Word files, spreadsheets or notes.</Empty>
      ) : (
        <div className="knowledge-grid">
          <div className="stack" style={{ gap: "var(--space-2)" }}>
            {cols.data.map((c) => (
              <button key={c.collection_id} className={`collection-item${c.collection_id === active ? " active" : ""}`} onClick={() => { setActive(c.collection_id); setResults(null); }}>
                <div className="row between" style={{ flexWrap: "nowrap" }}><b className="truncate">{c.name}</b><span className={`badge ${c.scope === "global" ? "accent" : ""}`}>{c.scope === "global" ? "Shared" : "Mine"}</span></div>
                <span className="xs muted tnum">{c.documents} document{c.documents === 1 ? "" : "s"} · {c.chunks.toLocaleString()} passage{c.chunks === 1 ? "" : "s"}</span>
              </button>
            ))}
          </div>

          {current && (
            <div className="stack">
              <div className="card">
                <div className="row between" style={{ alignItems: "flex-start" }}>
                  <div>
                    <h2 style={{ margin: 0, fontSize: "var(--text-lg)" }}>{current.name}</h2>
                    {current.description && <p className="small muted" style={{ margin: "var(--space-1) 0 0" }}>{current.description}</p>}
                  </div>
                  {canWrite && <button className="btn ghost sm danger" onClick={() => confirm(`Delete "${current.name}" and all its documents?`) && delCol.mutate(current.collection_id)}><Trash2 size={14} />Delete</button>}
                </div>
                {canWrite && (
                  <div className={`dropzone${drag ? " drag" : ""}`} style={{ marginTop: "var(--space-4)" }}
                    onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)}
                    onDrop={(e) => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
                    onClick={() => fileRef.current?.click()} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && fileRef.current?.click()}>
                    <Upload size={20} />
                    <div><b>Drop files here</b> or click to choose</div>
                    <div className="xs faint">{formats.data?.extensions.join("  ") ?? ""}</div>
                    <input ref={fileRef} type="file" multiple hidden accept={formats.data?.extensions.join(",")} onChange={(e) => { if (e.target.files) onFiles(e.target.files); e.target.value = ""; }} />
                  </div>
                )}
                {uploading.length > 0 && <div className="xs muted" style={{ marginTop: "var(--space-2)" }}>Uploading {uploading.join(", ")}…</div>}
              </div>

              <div className="card" style={{ padding: 0 }}>
                {docs.isLoading ? <div style={{ padding: "var(--space-4)" }}><SkeletonRows n={3} /></div> : docs.error ? (
                  <div style={{ padding: "var(--space-4)" }} className="stack">
                    <ErrorBox error={docs.error} />
                    <div><button className="btn sm" onClick={() => docs.refetch()}>Try again</button></div>
                  </div>
                ) : !docs.data?.length ? (
                  <Empty icon={<FileText size={24} />} title="No documents in this collection" />
                ) : (
                  <>
                    <div className="stack" style={{ padding: "var(--space-3) var(--space-4) 0", gap: "var(--space-2)" }}>
                      <div className="row" style={{ flexWrap: "nowrap", gap: "var(--space-2)" }}>
                        <input className="input" style={{ flex: 1 }} placeholder="Filter documents…" value={docFilter} onChange={(e) => setDocFilter(e.target.value)} aria-label="Filter documents" />
                        <div className="row" style={{ gap: 4, flexWrap: "nowrap" }} role="group" aria-label="Status filter">
                          {(["all", "ready", "processing", "failed"] as const).map((s) => (
                            <button key={s} type="button" className={`btn sm${statusFilter === s ? " primary" : " ghost"}`}
                              onClick={() => setStatusFilter(s)}>
                              {s === "all" ? "All" : s[0].toUpperCase() + s.slice(1)}{statusCounts[s] ? ` (${statusCounts[s]})` : ""}
                            </button>
                          ))}
                        </div>
                      </div>
                      {canWrite && selected.size > 0 && (
                        <div className="row between" style={{ flexWrap: "nowrap" }}>
                          <span className="xs muted">{selected.size} selected</span>
                          <button className="btn sm danger" onClick={() => setBulkConfirm(true)} disabled={delDocs.isPending}><Trash2 size={13} />Delete selected</button>
                        </div>
                      )}
                    </div>
                    {!filteredDocs.length ? (
                      <Empty icon={<Search size={24} />} title="No documents match the current filters" />
                    ) : (
                      <div className="table-wrap" style={{ border: 0 }}>
                        <table className="table">
                          <thead><tr>
                            {canWrite && <th style={{ width: 28 }}><input type="checkbox" checked={allFilteredSelected} onChange={toggleAllFiltered} aria-label="Select all filtered documents" /></th>}
                            <th>Document</th><th>Status</th><th className="num">Passages</th><th className="num">Size</th><th>Added</th><th />
                          </tr></thead>
                          <DocTree docs={filteredDocs} canWrite={canWrite} selected={selected} onToggle={toggleDoc}
                            onDelete={(id) => delDoc.mutate(id)} onAnalyse={runAnalysis} busyDoc={busyDoc}
                            canAnalyse={flags.any("sydney_summaries_v1","sydney_treaty_analysis_v1")}
                            onDetail={setDetailDoc} />
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="card stack">
                <form className="row" onSubmit={(e) => { e.preventDefault(); if (query.trim()) search.mutate(); }} style={{ flexWrap: "nowrap" }}>
                  <input className="input" placeholder={`Test search in ${current.name}`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search this collection" />
                  <button className="btn" disabled={search.isPending || !query.trim()}><Search size={15} />Search</button>
                </form>
                <ErrorBox error={search.error} />
                {results && (results.length === 0 ? <div className="small muted">No matching passages.</div> : results.map((r) => (
                  <div key={r.cite_id} className="source" style={{ cursor: "default", maxWidth: "none" }}>
                    <b>{r.document_name}{r.page ? ` · p.${r.page}` : ""}{r.relevance != null ? ` · ${Math.round(r.relevance * 100)}%` : ""}</b>
                    <span>{r.question ? `${r.question} — ` : ""}{r.text}</span>
                  </div>
                )))}
              </div>
            </div>
          )}
        </div>
      )}
      {analysis && <Dialog title={analysis.title} onClose={() => setAnalysis(null)} wide><div className="answer" style={{ whiteSpace: "pre-wrap" }}>{analysis.text}</div></Dialog>}
      {detailDoc && <DocDetailDialog documentId={detailDoc.document_id} name={detailDoc.name} onClose={() => setDetailDoc(null)} />}
      {bulkConfirm && (
        <Dialog title="Delete selected documents" onClose={() => setBulkConfirm(false)}>
          <div className="stack">
            <p className="small" style={{ margin: 0 }}>
              Delete {selected.size} document{selected.size === 1 ? "" : "s"} from “{current?.name}”? This removes their passages from search and cannot be undone.
            </p>
            <ul className="small muted" style={{ margin: 0, paddingLeft: "1.2em", maxHeight: 160, overflow: "auto" }}>
              {selectedDocs.slice(0, 50).map((d) => <li key={d.document_id} className="truncate">{d.name}</li>)}
              {selectedDocs.length > 50 && <li>…and {selectedDocs.length - 50} more</li>}
            </ul>
            <ErrorBox error={delDocs.error} />
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button className="btn ghost" onClick={() => setBulkConfirm(false)}>Cancel</button>
              <button className="btn danger" disabled={delDocs.isPending} onClick={() => delDocs.mutate(selectedDocs.map((d) => d.document_id))}>
                <Trash2 size={14} />{delDocs.isPending ? "Deleting…" : `Delete ${selected.size}`}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {creating && <NewCollection onClose={() => setCreating(false)} onCreated={(c) => { qc.invalidateQueries({ queryKey: ["collections"] }); setActive(c.collection_id); }} />}
    </div>
  );
}

// ---- folder tree -----------------------------------------------------------
type TreeNode = { name: string; path: string; folders: Map<string, TreeNode>; docs: Doc[] };

export function docTree(docs: Doc[]): TreeNode {
  const root: TreeNode = { name: "", path: "", folders: new Map(), docs: [] };
  for (const d of docs) {
    const parts = d.name.split("/");
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      if (!node.folders.has(seg)) {
        node.folders.set(seg, { name: seg, path: parts.slice(0, i + 1).join("/"), folders: new Map(), docs: [] });
      }
      node = node.folders.get(seg)!;
    }
    node.docs.push(d);
  }
  return root;
}

function folderDocCount(n: TreeNode): number {
  let c = n.docs.length;
  for (const f of n.folders.values()) c += folderDocCount(f);
  return c;
}

function DocTree({ docs, canWrite, selected, onToggle, onDelete, onAnalyse, busyDoc, canAnalyse = true, onDetail }: {
  docs: Doc[]; canWrite: boolean; selected: Set<string>; onToggle: (id: string) => void;
  onDelete: (id: string) => void; onAnalyse: (d: Doc, kind: "summary" | "treaty") => void; busyDoc: string | null;
  canAnalyse?: boolean; onDetail?: (d: Doc) => void;
}) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const root = docTree(docs);
  const toggle = (p: string) => setOpen((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });

  const renderNode = (node: TreeNode, depth: number): React.ReactNode => {
    const folders = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
    const files = [...node.docs].sort((a, b) => a.name.localeCompare(b.name));
    return (
      <>
        {folders.map((f) => {
          const isOpen = open.has(f.path);
          const count = folderDocCount(f);
          return (
            <Fragment key={f.path}>
              <tr className="folder-row" onClick={() => toggle(f.path)} style={{ cursor: "pointer" }}>
                <td colSpan={canWrite ? 7 : 6}>
                  <div className="row" style={{ gap: "var(--space-2)", paddingLeft: depth * 18, flexWrap: "nowrap" }}>
                    {isOpen ? <ChevronDown size={14} className="faint" /> : <ChevronRight size={14} className="faint" />}
                    <Folder size={14} className="faint" />
                    <b>{f.name}</b>
                    <span className="xs muted tnum">{count} document{count === 1 ? "" : "s"}</span>
                  </div>
                </td>
              </tr>
              {isOpen && renderNode(f, depth + 1)}
            </Fragment>
          );
        })}
        {files.map((d) => {
          const base = d.name.split("/").pop() ?? d.name;
          return (
            <tr key={d.document_id}>
              {canWrite && <td style={{ width: 28 }}><input type="checkbox" checked={selected.has(d.document_id)} onChange={() => onToggle(d.document_id)} aria-label={`Select ${d.name}`} /></td>}
              <td><div className="row" style={{ gap: "var(--space-2)", paddingLeft: depth * 18 + 22, flexWrap: "nowrap" }}><FileText size={14} className="faint" /><span className="truncate" title={d.name}>{base}</span></div>{d.error && <div className="xs" style={{ color: "var(--danger)" }}>{d.error}</div>}</td>
              <td>{statusBadge(d)}</td>
              <td className="num tnum">{d.chunks ?? "—"}</td>
              <td className="num tnum">{fmtBytes(d.bytes)}</td>
              <td className="xs muted">{fmtDate(d.created_at)}</td>
              <td className="num">
                <div className="row" style={{ gap: 2, justifyContent: "flex-end", flexWrap: "nowrap" }}>
                  {onDetail && <button className="btn ghost icon sm" aria-label={`Details for ${d.name}`} title="Details" onClick={() => onDetail(d)}><Eye size={13} /></button>}
                  {d.status === "ready" && <>
                    {canAnalyse && <>
                    <button className="btn ghost sm" disabled={busyDoc === d.document_id} onClick={() => onAnalyse(d, "summary")}>Summarise</button>
                    <button className="btn ghost sm" disabled={busyDoc === d.document_id} onClick={() => onAnalyse(d, "treaty")}>Treaty</button>
                    </>}
                  </>}
                  {canWrite && <button className="btn ghost icon sm" aria-label={`Delete ${d.name}`} onClick={() => onDelete(d.document_id)}><Trash2 size={13} /></button>}
                </div>
              </td>
            </tr>
          );
        })}
      </>
    );
  };

  return <tbody>{renderNode(root, 0)}</tbody>;
}
