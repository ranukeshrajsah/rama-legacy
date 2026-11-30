import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Network, Download, FileText, Layers, Link2, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { api, type ConversationEntry } from "../api";
import { useSydneyFlags } from "../hooks/useSydneyFlags";
import { sydneyApi, type ProjectDocument, type ProjectChatLink, type StoredSummary, type SummaryStyle, type ProjectStats } from "../lib/sydneyApi";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";
import DocumentUploader from "../components/sydney/DocumentUploader";
import AskBox from "../components/sydney/AskBox";
import ActivityTab from "../components/project/ActivityTab";
import type { Collection } from "../api";

type Tab = "overview" | "documents" | "chats" | "analyses" | "ask" | "activity";
const VALID_TABS: Tab[] = ["overview", "documents", "chats", "analyses", "ask", "activity"];
type ProjectDetailData = { project_id: string; title: string; description?: string; archived?: boolean; created_at?: string; updated_at?: string; documents?: ProjectDocument[]; chats?: ProjectChatLink[] };

const STYLES: [SummaryStyle, string][] = [["executive", "Executive"], ["detailed", "Detailed"], ["sectioned", "Sectioned"], ["critical", "Critical"]];

function DocStatus({ documentId, fallback }: { documentId: string; fallback: string }) {
  // B6: poll /documents/{id}/status while the doc is not in a terminal stage.
  const q = useQuery({
    queryKey: ["doc-status", documentId],
    queryFn: () => sydneyApi.documentStatus(documentId).catch(() => null),
    refetchInterval: (query) => {
      const st = query.state.data?.stage;
      return st && !["indexed", "failed", "deleted", "ready"].includes(st) ? 2000 : false;
    },
  });
  const st = q.data;
  if (!st) return statusBadge(fallback);
  if (st.stage === "indexed" || st.stage === "ready") return <span className="badge ok">{st.stage === "indexed" ? "Indexed" : "Ready"}</span>;
  if (st.stage === "failed") return <span className="badge danger" title={st.error ?? ""}>Failed</span>;
  if (st.stage === "deleted") return <span className="badge">Deleted</span>;
  return <span className="badge warn">{st.stage}{typeof st.progress === "number" ? ` ${Math.round(st.progress)}%` : ""}</span>;
}

function statusBadge(s: string) {
  if (s === "ready" || s === "indexed") return <span className="badge ok">{s === "indexed" ? "Indexed" : "Ready"}</span>;
  if (s === "failed") return <span className="badge danger">Failed</span>;
  if (s === "deleted") return <span className="badge">Deleted</span>;
  return <span className="badge warn">{s}</span>;
}

function References({ projectId }: { projectId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const cols = useQuery({ queryKey: ["collections"], queryFn: () => api<Collection[]>("/api/knowledge/collections") });
  // B1: server-side project -> collection references
  const refsQ = useQuery({
    queryKey: ["project-refs", projectId],
    queryFn: () => sydneyApi.getProjectCollections(projectId).catch(() => null),
  });
  const refs = refsQ.data?.collection_ids ?? [];
  const hidden = refsQ.data?.hidden ?? 0;
  const toggle = async (id: string) => {
    const next = refs.includes(id) ? refs.filter((x) => x !== id) : [...refs, id];
    try {
      await sydneyApi.setProjectCollections(projectId, next);
      qc.invalidateQueries({ queryKey: ["project-refs", projectId] });
      toast("References saved");
    } catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <div className="card stack">
      <div className="row between"><h2 className="card-title" style={{ margin: 0 }}>Collections</h2>
        <span className="xs faint">{refs.length ? `${refs.length} referenced${hidden ? ` · ${hidden} hidden` : ""}` : "All your collections"}</span></div>
      <p className="xs muted" style={{ margin: 0 }}>Chats in this project search the collections you tick here. This list is saved in this browser until the server supports project references.</p>
      {cols.data?.map((c) => (
        <label key={c.collection_id} className="check"><input type="checkbox" checked={refs.includes(c.collection_id)} onChange={() => toggle(c.collection_id)} />{c.name} <span className="xs faint">{c.documents} docs</span></label>
      ))}
    </div>
  );
}

function Overview({ projectId, stats, createdAt, updatedAt }: { projectId: string; stats?: ProjectStats; createdAt?: string; updatedAt?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const notes = useQuery({ queryKey: ["project-notes", projectId], queryFn: () => sydneyApi.getProjectNotes(projectId) });
  const [text, setText] = useState("");
  const [dirty, setDirty] = useState(false);
  useEffect(() => { if (notes.data && !dirty) setText(notes.data.notes ?? ""); }, [notes.data, dirty]);
  const save = useMutation({
    mutationFn: () => sydneyApi.saveProjectNotes(projectId, text),
    onSuccess: () => { setDirty(false); qc.invalidateQueries({ queryKey: ["project-notes", projectId] }); toast("Notes saved"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const kpis: [string, number | string][] = [
    ["Documents", stats?.document_count ?? 0], ["Indexed", stats?.indexed_count ?? 0],
    ["Chats", stats?.chat_count ?? 0], ["Analyses", stats?.summary_count ?? 0],
  ];
  return (
    <div className="stack" style={{ gap: "var(--space-6)" }}>
      <div className="grid grid-4">
        {kpis.map(([k, v]) => (
          <div key={k} className="card kpi"><span className="kpi-label">{k}</span><span className="kpi-value tnum">{v}</span></div>
        ))}
      </div>
      <div className="card stack">
        <h2 className="card-title" style={{ margin: 0 }}>Details</h2>
        <div className="stack" style={{ gap: "var(--space-2)" }}>
          <div className="row between"><span className="xs muted">Created</span><span className="xs tnum">{fmtDate(createdAt)}</span></div>
          <div className="row between"><span className="xs muted">Last updated</span><span className="xs tnum">{fmtDate(updatedAt)}</span></div>
          <div className="row between"><span className="xs muted">Linked chats</span><span className="xs tnum">{stats?.chat_count ?? 0}</span></div>
          <div className="row between"><span className="xs muted">Indexed chunks</span><span className="xs tnum">{stats?.chunk_count ?? "—"}</span></div>
          {stats?.last_activity && <div className="row between"><span className="xs muted">Last activity</span><span className="xs tnum">{fmtDate(stats.last_activity)}</span></div>}
        </div>
      </div>
      <div className="card stack">
        <div className="row between"><h2 className="card-title" style={{ margin: 0 }}>Notes</h2>
          <button className="btn sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Saving…" : "Save notes"}</button>
        </div>
        <ErrorBox error={notes.error} />
        {notes.isLoading ? <SkeletonRows n={2} /> : (
          <textarea className="textarea" rows={8} maxLength={100000} placeholder="Working notes, decisions and open questions for this project." value={text}
            onChange={(e) => { setText(e.target.value); setDirty(true); }} aria-label="Project notes" />
        )}
        {stats?.last_activity && <p className="xs faint" style={{ margin: 0 }}>Last activity {fmtDate(stats.last_activity)}</p>}
      </div>
      <References projectId={projectId} />
    </div>
  );
}

function Documents({ projectId, documents }: { projectId: string; documents: ProjectDocument[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [picked, setPicked] = useState<ProjectDocument | null>(null);
  const [style, setStyle] = useState<SummaryStyle>("executive");
  const [maxWords, setMaxWords] = useState(500);
  const flags = useSydneyFlags();
  const canPin = flags.on("sydney_conflict_pins_v1");
  const pinQ = useQuery({
    queryKey: ["conflict-pin", projectId],
    queryFn: () => sydneyApi.getConflictPin(projectId).catch(() => null),
    enabled: canPin,
  });
  const pinnedId = pinQ.data?.conflict_pin ?? null;
  const setPin = useMutation({
    mutationFn: (documentId: string | null) => sydneyApi.setConflictPin(projectId, documentId),
    onSuccess: () => { toast("Conflict pin saved"); qc.invalidateQueries({ queryKey: ["conflict-pin", projectId] }); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["project", projectId] }); qc.invalidateQueries({ queryKey: ["project-stats", projectId] }); };
  const index = useMutation({
    mutationFn: (id: string) => sydneyApi.indexDocument(projectId, id),
    onSuccess: () => { toast("Indexing started"); refresh(); }, onError: (e: Error) => toast(e.message, "error"),
  });
  const summarize = useMutation({
    mutationFn: (d: ProjectDocument) => sydneyApi.summarizeDocument(d.document_id, { style, max_words: maxWords }),
    onSuccess: () => { toast("Summary saved to Analyses"); setPicked(null); qc.invalidateQueries({ queryKey: ["summaries", projectId] }); refresh(); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const treaty = useMutation({
    mutationFn: (d: ProjectDocument) => sydneyApi.treatyAnalysis(d.document_id),
    onSuccess: () => { toast("Treaty analysis saved to Analyses"); qc.invalidateQueries({ queryKey: ["summaries", projectId] }); refresh(); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const del = useMutation({
    mutationFn: (id: string) => sydneyApi.deleteDocument(id),
    onSuccess: () => { toast("Document removed"); refresh(); }, onError: (e: Error) => toast(e.message, "error"),
  });
  return (
    <div className="stack" style={{ gap: "var(--space-6)" }}>
      <DocumentUploader projectId={projectId} />
      {!documents.length ? <Empty icon={<FileText size={24} />} title="No documents yet">Upload PDF, Word, Markdown, CSV or EPUB files to start.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Document</th><th>Status</th><th className="num">Pages</th><th>Actions</th></tr></thead>
            <tbody>{documents.map((d) => (
              <tr key={d.document_id}>
                <td>
                  <b>{d.title || d.filename}</b>
                  {canPin && pinnedId === d.document_id && (
                    <span className="badge accent" title="Preferred source when Sydney finds conflicting evidence in this project.">pinned</span>
                  )}
                  <div className="xs muted">{d.filename}</div>
                </td>
                <td><DocStatus documentId={d.document_id} fallback={d.status} /></td>
                <td className="num tnum">{d.page_count ?? "—"}</td>
                <td>
                  <div className="row" style={{ gap: 4 }}>
                    <button className="btn ghost sm" onClick={() => index.mutate(d.document_id)} disabled={index.isPending}>Index</button>
                    {flags.on("sydney_summaries_v1") && <button className="btn ghost sm" onClick={() => setPicked(d)}>Summarise</button>}
                    {flags.any("sydney_treaty_analysis_v1", "sydney_summaries_v1") && <button className="btn ghost sm" onClick={() => treaty.mutate(d)} disabled={treaty.isPending}>Treaty</button>}
                    {canPin && (pinnedId === d.document_id ? (
                      <button className="btn ghost sm" onClick={() => setPin.mutate(null)} disabled={setPin.isPending} title="Remove this document as the preferred conflict source"><PinOff size={13} />Unpin</button>
                    ) : (
                      <button className="btn ghost sm" onClick={() => setPin.mutate(d.document_id)} disabled={setPin.isPending} title="Pin as the preferred source when answers conflict"><Pin size={13} />Pin</button>
                    ))}
                    <button className="btn ghost icon sm danger" aria-label={`Remove ${d.filename}`} onClick={() => confirm(`Remove ${d.filename}?`) && del.mutate(d.document_id)}><Trash2 size={13} /></button>
                  </div>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {picked && (
        <Dialog title={`Summarise ${picked.title || picked.filename}`} onClose={() => setPicked(null)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); summarize.mutate(picked); }}>
            <ErrorBox error={summarize.error} />
            <Field label="Style"><select className="select" value={style} onChange={(e) => setStyle(e.target.value as SummaryStyle)}>{STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            <Field label="Maximum words" hint="50 to 5000"><input className="input" type="number" min={50} max={5000} value={maxWords} onChange={(e) => setMaxWords(Number(e.target.value) || 500)} /></Field>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn ghost" onClick={() => setPicked(null)}>Cancel</button>
              <button className="btn primary" disabled={summarize.isPending}>{summarize.isPending ? "Summarising…" : "Summarise"}</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

function Chats({ projectId, linked }: { projectId: string; linked: ProjectChatLink[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [chatId, setChatId] = useState("");
  const convs = useQuery({ queryKey: ["conversations"], queryFn: () => api<ConversationEntry[]>("/api/conversations") });
  const titles = new Map((convs.data ?? []).map((c) => [c.id, c.title || "Untitled"]));
  // The project payload may return bare chat-id strings (list_chats) or
  // {chat_id, added_at} objects — normalize both shapes.
  const links = (linked as Array<ProjectChatLink | string>).map((l) =>
    typeof l === "string" ? { chat_id: l } : l);
  const linkedIds = new Set(links.map((l) => l.chat_id));
  const link = useMutation({
    mutationFn: (id: string) => sydneyApi.addProjectChat(projectId, id),
    onSuccess: () => { setChatId(""); toast("Chat linked"); qc.invalidateQueries({ queryKey: ["project", projectId] }); },
    onError: () => toast("Could not link that chat", "error"),
  });
  const available = (convs.data ?? []).filter((c) => !linkedIds.has(c.id));
  return (
    <div className="stack" style={{ gap: "var(--space-6)" }}>
      <form className="card row" style={{ flexWrap: "nowrap" }} onSubmit={(e) => { e.preventDefault(); if (chatId) link.mutate(chatId); }}>
        <select className="select" value={chatId} onChange={(e) => setChatId(e.target.value)} aria-label="Choose a chat to link">
          <option value="">Choose a chat to link…</option>
          {available.map((c) => <option key={c.id} value={c.id}>{c.title || "Untitled"}</option>)}
        </select>
        <button className="btn" disabled={!chatId || link.isPending}><Link2 size={15} />Link chat</button>
      </form>
      {!links.length ? <Empty title="No chats linked">Link a conversation above, or start one in Chat and link it here.</Empty> : (
        <div className="stack" style={{ gap: "var(--space-2)" }}>
          {links.map((l) => (
            <Link key={l.chat_id} to={`/chat/${l.chat_id}`} className="card row between" style={{ color: "var(--text)", textDecoration: "none", flexWrap: "nowrap" }}>
              <span className="truncate">{titles.get(l.chat_id) ?? "Untitled chat"}</span>
              <span className="xs faint">{l.added_at ? fmtDate(l.added_at) : ""}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

type Analysis = StoredSummary;

function Analyses({ projectId, documents }: { projectId: string; documents: ProjectDocument[] }) {
  const names = new Map(documents.map((d) => [d.document_id, d.title || d.filename]));
  const q = useQuery({
    queryKey: ["summaries", projectId],
    queryFn: async () => {
      const r = await sydneyApi.listSummaries(projectId);
      return (Array.isArray(r) ? r : r.summaries ?? []) as Analysis[];
    },
  });
  const [open, setOpen] = useState<Analysis | null>(null);
  if (q.isLoading) return <SkeletonRows n={3} />;
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data?.length) return <Empty title="No analyses yet">Summarise or run Treaty analysis on a document. Results are saved here.</Empty>;
  return (
    <>
      <div className="stack" style={{ gap: "var(--space-2)" }}>
        {q.data.map((a, i) => (
          <button key={a.summary_id ?? i} className="card row between" style={{ textAlign: "left", cursor: "pointer", flexWrap: "nowrap" }} onClick={() => setOpen(a)}>
            <span className="truncate"><b>{a.kind === "treaty_analysis" ? "Treaty analysis" : `Summary · ${a.style ?? ""}`}</b> · {names.get(a.document_id) ?? "Document"}</span>
            <span className="xs faint">{a.created_at ? fmtDate(a.created_at) : ""}</span>
          </button>
        ))}
      </div>
      {open && (
        <Dialog title={open.kind === "treaty_analysis" ? "Treaty analysis" : "Summary"} onClose={() => setOpen(null)} wide>
          <div className="answer" style={{ whiteSpace: "pre-wrap" }}>{open.content ?? open.answer ?? "No content saved."}</div>
        </Dialog>
      )}
    </>
  );
}

export default function ProjectDetailPage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const flags = useSydneyFlags();
  const initialTab = searchParams.get("tab");
  const [tab, setTabState] = useState<Tab>(initialTab && VALID_TABS.includes(initialTab as Tab) ? (initialTab as Tab) : "overview");
  // Activity feed needs sydney_projects_v1; hidden entirely when the flag is
  // off or the endpoint 404s (older backend).
  const [activityMissing, setActivityMissing] = useState(false);
  const showActivity = flags.on("sydney_projects_v1") && !activityMissing;

  // Keep ?tab=… in sync so canvas/other pages can deep-link here.
  const setTab = (k: Tab) => {
    setTabState(k);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", k);
      return next;
    }, { replace: true });
  };
  useEffect(() => {
    const t = searchParams.get("tab");
    if (t && VALID_TABS.includes(t as Tab) && t !== tab) setTabState(t as Tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
  const activeTab: Tab = tab === "activity" && !showActivity ? "overview" : tab;
  const handleActivityMissing = useCallback(() => {
    setActivityMissing(true);
    setTabState("overview");
    setSearchParams((prev) => { const n = new URLSearchParams(prev); n.set("tab", "overview"); return n; }, { replace: true });
  }, [setSearchParams]);

  const project = useQuery({ queryKey: ["project", projectId], queryFn: () => sydneyApi.getProject(projectId) as unknown as Promise<ProjectDetailData> });
  const stats = useQuery({ queryKey: ["project-stats", projectId], queryFn: () => sydneyApi.projectStats(projectId) });
  const [renaming, setRenaming] = useState(false);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameDesc, setRenameDesc] = useState("");
  const archive = useMutation({
    mutationFn: (archived: boolean) => sydneyApi.setProjectArchived(projectId, archived),
    onSuccess: (_d, archived) => { qc.invalidateQueries({ queryKey: ["project", projectId] }); qc.invalidateQueries({ queryKey: ["projects"] }); toast(archived ? "Project archived" : "Project restored"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const remove = useMutation({
    mutationFn: () => sydneyApi.deleteProject(projectId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["projects"] }); toast("Project deleted"); navigate("/projects"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const rename = useMutation({
    mutationFn: () => sydneyApi.renameProject(projectId, {
      title: renameTitle.trim() || undefined,
      description: renameDesc.trim(),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["project", projectId] });
      qc.invalidateQueries({ queryKey: ["projects"] });
      toast("Project updated");
      setRenaming(false);
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const exportZip = useMutation({
    mutationFn: async () => {
      const blob = await sydneyApi.downloadProjectZip(projectId);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), { href: url, download: `${project.data?.title ?? "project"}.zip` });
      a.click(); URL.revokeObjectURL(url);
    },
    onSuccess: () => toast("Export downloaded"),
    onError: (e: Error) => toast(e.message, "error"),
  });

  if (project.isLoading) return <div className="page"><SkeletonRows n={4} /></div>;
  if (project.error || !project.data) return (
    <div className="page"><ErrorBox error={project.error ?? new Error("This project could not be loaded.")} />
      <div className="row" style={{ marginTop: "var(--space-3)" }}>
        <button className="btn sm" onClick={() => project.refetch()}>Try again</button>
        <Link to="/projects" className="small">Back to projects</Link>
      </div></div>
  );
  const p = project.data;
  const docs = p.documents ?? [];
  const tabs: [Tab, string][] = [["overview", "Overview"], ["documents", `Documents (${docs.length})`], ["chats", `Chats (${p.chats?.length ?? 0})`], ["analyses", "Analyses"], ["ask", "Ask"], ...(showActivity ? [["activity", "Activity"] as [Tab, string]] : [])];

  return (
    <div className="page">
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <p className="xs muted" style={{ margin: 0 }}><Link to="/projects">Projects</Link> / {p.title}{p.archived ? " · Archived" : ""}</p>
          <h1 className="page-title">{p.title}</h1>
          {p.description && <p className="page-sub">{p.description}</p>}
        </div>
        <div className="row">
          <Link className="btn ghost" to={`/projects/${projectId}/canvas`}><Network size={15} />Canvas</Link>
          <button className="btn ghost" onClick={() => exportZip.mutate()} disabled={exportZip.isPending}><Download size={15} />{exportZip.isPending ? "Exporting…" : "Export"}</button>
          <button className="btn ghost" onClick={() => archive.mutate(!p.archived)} disabled={archive.isPending}>{archive.isPending ? "Working…" : p.archived ? "Restore" : "Archive"}</button>
          <button className="btn ghost" onClick={() => { setRenameTitle(p.title); setRenameDesc(p.description ?? ""); setRenaming(true); }}><Pencil size={15} />Rename</button>
          <button className="btn ghost danger" disabled={remove.isPending} onClick={() => { if (!remove.isPending && confirm(`Delete "${p.title}"? Its chats and documents are not deleted.`)) remove.mutate(); }}><Trash2 size={15} />{remove.isPending ? "Deleting…" : "Delete"}</button>
        </div>
      </div>

      <nav className="tabs" role="tablist" aria-label="Project sections">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={activeTab === k} className={`tab${activeTab === k ? " active" : ""}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </nav>

      {activeTab === "overview" && <Overview projectId={projectId} stats={stats.data} createdAt={p.created_at} updatedAt={p.updated_at} />}
      {activeTab === "documents" && <Documents projectId={projectId} documents={docs} />}
      {activeTab === "chats" && <Chats projectId={projectId} linked={p.chats ?? []} />}
      {activeTab === "analyses" && <Analyses projectId={projectId} documents={docs} />}
      {activeTab === "ask" && <AskBox projectId={projectId} documents={docs.map((d) => ({ document_id: d.document_id, filename: d.title || d.filename }))} />}
      {activeTab === "activity" && showActivity && <ActivityTab projectId={projectId} onMissing={handleActivityMissing} />}
      {!!p.archived && <p className="xs faint" style={{ marginTop: "var(--space-6)" }}><Layers size={12} style={{ verticalAlign: "-2px" }} /> This project is archived. Restore it to add content.</p>}
      {renaming && (
        <Dialog title={`Rename ${p.title}`} onClose={() => setRenaming(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); rename.mutate(); }}>
            <ErrorBox error={rename.error} />
            <Field label="Title"><input className="input" value={renameTitle} onChange={(e) => setRenameTitle(e.target.value)} maxLength={200} /></Field>
            <Field label="Description"><textarea className="textarea" rows={3} value={renameDesc} onChange={(e) => setRenameDesc(e.target.value)} maxLength={2000} /></Field>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn ghost" onClick={() => setRenaming(false)}>Cancel</button>
              <button className="btn primary" disabled={rename.isPending || !renameTitle.trim()}>{rename.isPending ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
