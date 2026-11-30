import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Network, Plus } from "lucide-react";
import {
  SydneyApiError,
  sydneyApi,
  type CanvasDocument,
  type CanvasItem,
  type CanvasItemType,
} from "../lib/sydneyApi";
import { useSydneyFlags } from "../hooks/useSydneyFlags";
import { Empty, ErrorBox, SkeletonRows, useToast } from "../ui";
import { ItemCard } from "../components/canvas/ItemCard";
import { ItemDialog, type ItemDraft } from "../components/canvas/ItemDialog";
import { EvidenceDialog } from "../components/canvas/EvidenceDialog";
import { ActivityTimeline } from "../components/canvas/ActivityTimeline";
import { IntelPanel } from "../components/canvas/IntelPanel";
import { CANVAS_TYPES, typeMeta } from "../components/canvas/meta";

const canvasKey = (projectId: string) => ["canvas", projectId] as const;

function newItemId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `item-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function makeItem(draft: ItemDraft): CanvasItem {
  const now = new Date().toISOString();
  return {
    id: newItemId(),
    type: draft.type,
    text: draft.text,
    status: draft.status || undefined,
    refs: [],
    evidence_ids: [],
    created_at: now,
    updated_at: now,
  };
}

function isUnavailable(error: unknown): boolean {
  return error instanceof SydneyApiError && error.status === 404;
}

function Unavailable({ reason }: { reason?: string }) {
  return (
    <Empty icon={<Network size={28} />} title="Research canvas is not available">
      {reason ??
        "The canvas feature is turned off for this workspace, or the server does not provide it yet."}
    </Empty>
  );
}

/** Shown when the route has no project id — pick a project to open its canvas. */
function ProjectPicker() {
  const projects = useQuery({
    queryKey: ["projects", false],
    queryFn: async () => (await sydneyApi.listProjects(false)).projects ?? [],
  });

  if (projects.isLoading) return <div className="page"><SkeletonRows n={4} /></div>;
  if (projects.error) {
    return (
      <div className="page stack" style={{ maxWidth: 560 }}>
        <ErrorBox error={projects.error} />
        <div><button className="btn sm" onClick={() => projects.refetch()}>Try again</button></div>
      </div>
    );
  }
  if (!projects.data?.length) {
    return (
      <div className="page">
        <Empty icon={<FolderKanban size={28} />} title="No projects yet">
          <Link to="/projects">Create a project</Link> first, then open its canvas.
        </Empty>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Research canvas</h1>
          <p className="page-sub">Choose a project to open its canvas — questions, claims, evidence and deliverables in one place.</p>
        </div>
      </div>
      <div className="grid grid-3">
        {projects.data.map((p) => (
          <Link
            key={p.project_id}
            to={`/projects/${p.project_id}/canvas`}
            className="card stack"
            style={{ gap: "var(--space-2)", color: "var(--text)", textDecoration: "none" }}
          >
            <b className="truncate" style={{ display: "block" }}>{p.title}</b>
            {p.description && <p className="small muted" style={{ margin: 0 }}>{p.description}</p>}
            <span className="xs faint">{p.document_count ?? 0} documents · {p.chat_count ?? 0} chats</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function CanvasWorkspace({ projectId }: { projectId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const flags = useSydneyFlags();
  const flagOn = flags.on("sydney_canvas_v1");
  const intelOn = flags.on("sydney_intel_v1");

  const [tab, setTab] = useState<"board" | "activity" | "analysis">("board");
  const [filter, setFilter] = useState<CanvasItemType | "all">("all");
  const [editing, setEditing] = useState<CanvasItem | null | undefined>(undefined);
  const [linking, setLinking] = useState<CanvasItem | null>(null);

  const canvas = useQuery({
    queryKey: canvasKey(projectId),
    queryFn: () => sydneyApi.getCanvas(projectId),
    enabled: flagOn,
    retry: (count, error) => !isUnavailable(error) && count < 2,
  });

  const items = useMemo(() => canvas.data?.items ?? [], [canvas.data]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const it of items) m.set(it.type, (m.get(it.type) ?? 0) + 1);
    return m;
  }, [items]);

  const visible = useMemo(
    () => (filter === "all" ? items : items.filter((it) => it.type === filter)),
    [items, filter],
  );

  /** PUT the whole document with optimistic update; rolls back on error. */
  const save = useMutation({
    mutationFn: (next: CanvasItem[]) => sydneyApi.putCanvas(projectId, next),
    onMutate: async (next) => {
      await qc.cancelQueries({ queryKey: canvasKey(projectId) });
      const prev = qc.getQueryData<CanvasDocument>(canvasKey(projectId));
      qc.setQueryData<CanvasDocument>(canvasKey(projectId), { items: next });
      return { prev };
    },
    onError: (e, _next, ctx) => {
      if (ctx?.prev) qc.setQueryData(canvasKey(projectId), ctx.prev);
      toast(e instanceof Error ? e.message : "Could not save the canvas", "error");
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: canvasKey(projectId) });
      void qc.invalidateQueries({ queryKey: ["project-activity", projectId] });
    },
  });

  const persist = (next: CanvasItem[], successMsg?: string) => {
    save.mutate(next, { onSuccess: () => successMsg && toast(successMsg) });
  };

  const openAdd = () => { save.reset(); setEditing(null); };
  const openEdit = (item: CanvasItem) => { save.reset(); setEditing(item); };

  const addItem = (draft: ItemDraft) => {
    const item = makeItem(draft);
    persist([...items, item], "Item added");
    setEditing(undefined);
  };

  const editItem = (id: string, draft: ItemDraft) => {
    persist(
      items.map((it) =>
        it.id === id
          ? { ...it, type: draft.type, text: draft.text, status: draft.status || undefined, updated_at: new Date().toISOString() }
          : it,
      ),
      "Item updated",
    );
    setEditing(undefined);
  };

  const removeItem = (item: CanvasItem) => {
    if (!confirm(`Delete this ${typeMeta(item.type).label.toLowerCase()}?`)) return;
    persist(items.filter((it) => it.id !== item.id), "Item deleted");
  };

  // ---- render gates ----
  if (flags.loading) return <div className="page"><SkeletonRows n={4} /></div>;
  if (!flagOn) {
    return (
      <div className="page">
        <PageHead projectId={projectId} />
        <Unavailable reason="The research canvas is turned off for this workspace (flag sydney_canvas_v1)." />
      </div>
    );
  }
  if (canvas.isLoading) return <div className="page"><SkeletonRows n={5} /></div>;
  if (canvas.error) {
    if (isUnavailable(canvas.error)) {
      return (
        <div className="page">
          <PageHead projectId={projectId} />
          <Unavailable />
        </div>
      );
    }
    return (
      <div className="page stack" style={{ maxWidth: 560 }}>
        <PageHead projectId={projectId} />
        <ErrorBox error={canvas.error} />
        <div><button className="btn sm" onClick={() => canvas.refetch()}>Try again</button></div>
      </div>
    );
  }

  return (
    <div className="page canvas-page">
      <PageHead projectId={projectId} />

      <nav className="tabs" role="tablist" aria-label="Canvas sections">
        <button role="tab" aria-selected={tab === "board"} className={`tab${tab === "board" ? " active" : ""}`} onClick={() => setTab("board")}>Canvas</button>
        <button role="tab" aria-selected={tab === "activity"} className={`tab${tab === "activity" ? " active" : ""}`} onClick={() => setTab("activity")}>Activity</button>
        {intelOn && (
          <button role="tab" aria-selected={tab === "analysis"} className={`tab${tab === "analysis" ? " active" : ""}`} onClick={() => setTab("analysis")}>Analysis</button>
        )}
      </nav>

      {tab === "activity" ? (
        <ActivityTimeline projectId={projectId} />
      ) : tab === "analysis" && intelOn ? (
        <IntelPanel projectId={projectId} />
      ) : (
        <div className="stack" style={{ gap: "var(--space-4)" }}>
          <div className="row" style={{ flexWrap: "wrap", gap: "var(--space-2)" }}>
            <button
              type="button"
              className={`chip${filter === "all" ? " active" : ""}`}
              onClick={() => setFilter("all")}
              aria-pressed={filter === "all"}
            >
              All ({items.length})
            </button>
            {CANVAS_TYPES.map((t) => {
              const n = counts.get(t.value) ?? 0;
              return (
                <button
                  key={t.value}
                  type="button"
                  className={`chip${filter === t.value ? " active" : ""}`}
                  onClick={() => setFilter(t.value)}
                  aria-pressed={filter === t.value}
                >
                  {t.label}{n ? ` (${n})` : ""}
                </button>
              );
            })}
            <span style={{ flex: 1 }} />
            <button className="btn primary sm" onClick={openAdd}>
              <Plus size={14} />Add item
            </button>
          </div>

          {!visible.length ? (
            items.length ? (
              <Empty title={`No ${typeMeta(filter).label.toLowerCase()} items`}>Pick another filter or add one.</Empty>
            ) : (
              <Empty icon={<Network size={28} />} title="This canvas is empty">
                Capture research questions, claims, evidence and deliverables for this project.
                <div style={{ marginTop: "var(--space-3)" }}>
                  <button className="btn primary sm" onClick={openAdd}>
                    <Plus size={14} />Add the first item
                  </button>
                </div>
              </Empty>
            )
          ) : (
            <div className="grid grid-3">
              {visible.map((item) => (
                <ItemCard
                  key={item.id}
                  item={item}
                  busy={save.isPending}
                  onEdit={openEdit}
                  onDelete={removeItem}
                  onLinkEvidence={(it) => setLinking(it)}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {editing !== undefined && (
        <ItemDialog
          initial={editing}
          saving={save.isPending}
          error={save.error}
          onClose={() => setEditing(undefined)}
          onSave={(draft) => (editing ? editItem(editing.id, draft) : addItem(draft))}
        />
      )}
      {linking && (
        <EvidenceDialog projectId={projectId} claim={linking} onClose={() => setLinking(null)} />
      )}
    </div>
  );
}

function PageHead({ projectId }: { projectId: string }) {
  return (
    <div className="page-head">
      <div style={{ minWidth: 0 }}>
        <p className="xs muted" style={{ margin: 0 }}>
          <Link to="/projects">Projects</Link> / <Link to={`/projects/${projectId}`}>Project</Link> / Canvas
        </p>
        <h1 className="page-title">Research canvas</h1>
        <p className="page-sub">Questions, claims, evidence and deliverables for this project.</p>
      </div>
    </div>
  );
}

export default function CanvasPage() {
  const { projectId = "" } = useParams();
  return projectId ? <CanvasWorkspace projectId={projectId} /> : <ProjectPicker />;
}
