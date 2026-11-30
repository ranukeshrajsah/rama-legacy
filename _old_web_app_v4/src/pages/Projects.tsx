import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderKanban, Plus } from "lucide-react";
import { sydneyApi, type Project, type ProjectScope } from "../lib/sydneyApi";
import { useSydneyFlags } from "../hooks/useSydneyFlags";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, useToast } from "../ui";
import { ProjectCard } from "../components/projects/ProjectCard";
import { ProjectScopeTabs } from "../components/projects/ScopeTabs";

function NewProject({ onClose, onCreated }: { onClose: () => void; onCreated: (p: Project) => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const m = useMutation({
    mutationFn: () => sydneyApi.createProject({ title: title.trim(), description: description.trim() }),
    onSuccess: (p) => { onCreated(p); onClose(); },
  });
  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (title.trim()) m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="Title"><input className="input" autoFocus required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Description" hint="Optional"><textarea className="textarea" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!title.trim() || m.isPending}>Create project</button>
        </div>
      </form>
    </Dialog>
  );
}

const EMPTY_COPY: Record<ProjectScope, { title: string; body: string }> = {
  mine: { title: "No projects yet", body: "Create one to start grouping related chats and documents." },
  org: { title: "Nothing shared with you", body: "Projects your teammates share with your organizations will appear here." },
  all: { title: "No projects yet", body: "Create one, or join an organization to see projects shared with you." },
};

export default function ProjectsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const flags = useSydneyFlags();
  const orgsEnabled = flags.on("sydney_orgs_v1");
  const [showArchived, setShowArchived] = useState(false);
  const [scope, setScope] = useState<ProjectScope>("mine");
  const [creating, setCreating] = useState(false);

  const effectiveScope: ProjectScope = orgsEnabled ? scope : "mine";

  const projects = useQuery({
    queryKey: ["projects", showArchived, effectiveScope],
    queryFn: async () =>
      (await sydneyApi.listProjects(showArchived, orgsEnabled ? effectiveScope : undefined)).projects ?? [],
  });

  // Org names for the "Shared · <org>" badge on org-visible cards.
  const orgs = useQuery({
    queryKey: ["orgs"],
    queryFn: async () => (await sydneyApi.listOrgs()).orgs ?? [],
    enabled: orgsEnabled,
    staleTime: 60000,
  });
  const orgNames = new Map((orgs.data ?? []).map((o) => [o.org_id, o.name]));

  const archive = useMutation({
    mutationFn: (v: { id: string; archived: boolean }) => sydneyApi.setProjectArchived(v.id, v.archived),
    onSuccess: (_d, v) => { qc.invalidateQueries({ queryKey: ["projects"] }); toast(v.archived ? "Project archived" : "Project restored"); },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const empty = EMPTY_COPY[effectiveScope];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Projects</h1>
          <p className="page-sub">Group chats, documents, notes and analyses around one body of work. A project uses your collections without copying them.</p>
        </div>
        <div className="row">
          <label className="check"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label>
          <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} />New project</button>
        </div>
      </div>

      {orgsEnabled && <ProjectScopeTabs value={scope} onChange={setScope} />}

      {projects.isLoading ? <SkeletonRows /> : projects.error ? (
        <div className="stack" style={{ maxWidth: 560 }}>
          <ErrorBox error={projects.error} />
          <div><button className="btn sm" onClick={() => projects.refetch()}>Try again</button></div>
        </div>
      ) : !projects.data?.length ? (
        <Empty icon={<FolderKanban size={28} />} title={empty.title}>{empty.body}</Empty>
      ) : (
        <div className="grid grid-3">
          {projects.data.map((p) => (
            <ProjectCard
              key={p.project_id}
              project={p}
              orgName={p.org_id ? (orgNames.get(p.org_id) ?? p.org_name) : p.org_name}
              onArchive={(archived) => archive.mutate({ id: p.project_id, archived })}
            />
          ))}
        </div>
      )}
      {creating && <NewProject onClose={() => setCreating(false)} onCreated={(p) => { qc.invalidateQueries({ queryKey: ["projects"] }); toast(`Created "${p.title}"`); }} />}
    </div>
  );
}
