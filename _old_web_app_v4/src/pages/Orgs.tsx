import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, Plus, Trash2, UserPlus } from "lucide-react";
import { sydneyApi, type OrgMember, type Project } from "../lib/sydneyApi";
import { useSydneyFlags } from "../hooks/useSydneyFlags";
import { Dialog, Empty, ErrorBox, Field, SkeletonRows, fmtDate, useToast } from "../ui";

function RoleBadge({ role }: { role?: string }) {
  const cls = role === "owner" ? "accent" : role === "admin" ? "warn" : "";
  return <span className={`badge ${cls}`}>{role ?? "member"}</span>;
}

function NewOrgDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (orgId: string) => void }) {
  const [name, setName] = useState("");
  const m = useMutation({
    mutationFn: () => sydneyApi.createOrg({ name: name.trim() }),
    onSuccess: (org) => { onCreated(org.org_id); onClose(); },
  });
  return (
    <Dialog title="New organization" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim()) m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="Name"><input className="input" autoFocus required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!name.trim() || m.isPending}>Create organization</button>
        </div>
      </form>
    </Dialog>
  );
}

function NewSharedProjectDialog({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const navigate = useNavigate();
  const m = useMutation({
    mutationFn: () => sydneyApi.createProject({ title: title.trim(), org_id: orgId }),
    onSuccess: (p) => { onClose(); navigate(`/projects/${p.project_id}`); },
  });
  return (
    <Dialog title="New shared project" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (title.trim()) m.mutate(); }}>
        <ErrorBox error={m.error} />
        <p className="small muted" style={{ margin: 0 }}>Members of this organization will be able to see and work in this project.</p>
        <Field label="Title"><input className="input" autoFocus required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!title.trim() || m.isPending}>Create project</button>
        </div>
      </form>
    </Dialog>
  );
}

function InviteMemberDialog({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState("member");
  const m = useMutation({
    mutationFn: () => sydneyApi.addOrgMember(orgId, { user_id: userId.trim(), role }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org", orgId] });
      toast("Member added");
      onClose();
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
  return (
    <Dialog title="Add member" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (userId.trim()) m.mutate(); }}>
        <ErrorBox error={m.error} />
        <Field label="User ID" hint="The user id from their profile.">
          <input className="input" autoFocus required maxLength={100} value={userId} onChange={(e) => setUserId(e.target.value)} />
        </Field>
        <Field label="Role">
          <select className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="member">member</option>
            <option value="admin">admin</option>
            <option value="owner">owner</option>
          </select>
        </Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!userId.trim() || m.isPending}>Add member</button>
        </div>
      </form>
    </Dialog>
  );
}

function MembersTable({ orgId, members, myRole }: { orgId: string; members: OrgMember[]; myRole: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const canManage = myRole === "owner" || myRole === "admin";
  const remove = useMutation({
    mutationFn: (userId: string) => sydneyApi.removeOrgMember(orgId, userId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["org", orgId] });
      toast("Member removed");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Member</th><th>Role</th><th>Added</th><th /></tr></thead>
        <tbody>
          {members.map((m) => {
            const canRemove = canManage && m.role !== "owner" && m.user_id !== undefined;
            return (
              <tr key={m.user_id}>
                <td>{m.username ?? m.user_id}<div className="xs faint">{m.username ? m.user_id : ""}</div></td>
                <td><RoleBadge role={m.role} /></td>
                <td className="xs muted">{m.added_at ? fmtDate(m.added_at) : "—"}</td>
                <td className="num">
                  {canRemove && (
                    <button className="btn ghost sm danger" disabled={remove.isPending}
                      onClick={() => {
                        if (window.confirm(`Remove ${m.username ?? m.user_id} from this organization?`)) {
                          remove.mutate(m.user_id);
                        }
                      }}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OrgDetail({ orgId, onBack }: { orgId: string; onBack: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [inviting, setInviting] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);

  const org = useQuery({ queryKey: ["org", orgId], queryFn: () => sydneyApi.getOrg(orgId) });
  const projects = useQuery({ queryKey: ["org-projects", orgId], queryFn: () => sydneyApi.listOrgProjects(orgId) });

  const rename = useMutation({
    mutationFn: () => sydneyApi.renameOrg(orgId, name.trim()),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["org", orgId] }); qc.invalidateQueries({ queryKey: ["orgs"] }); setRenaming(false); toast("Organization renamed"); },
    onError: (e: Error) => toast(e.message, "error"),
  });
  const del = useMutation({
    mutationFn: () => sydneyApi.deleteOrg(orgId),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["orgs"] }); toast("Organization deleted"); onBack(); },
    onError: (e: Error) => toast(e.message, "error"),
  });

  if (org.isLoading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (org.error || !org.data) {
    return (
      <div className="page stack" style={{ maxWidth: 560 }}>
        <button className="btn ghost sm" onClick={onBack}><ArrowLeft size={14} />All organizations</button>
        <ErrorBox error={org.error ?? new Error("Organization not found.")} />
        <div><button className="btn sm" onClick={() => org.refetch()}>Try again</button></div>
      </div>
    );
  }

  const o = org.data;
  const myRole = o.my_role ?? o.role ?? "member";
  const isOwner = myRole === "owner";
  const canManage = isOwner || myRole === "admin";
  const members = o.members ?? [];
  const sharedProjects = projects.data?.projects ?? [];

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <button className="btn ghost sm" onClick={onBack}><ArrowLeft size={14} />All organizations</button>
          <h1 className="page-title" style={{ marginTop: "var(--space-2)" }}>{o.name}</h1>
          <p className="page-sub">
            {o.created_at ? `Created ${fmtDate(o.created_at)} · ` : ""}
            You are <RoleBadge role={myRole} />
          </p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => { setName(o.name); setRenaming(true); }} disabled={!canManage}>Rename</button>
          <button className="btn primary" onClick={() => setCreatingProject(true)}><Plus size={16} />Shared project</button>
          {isOwner && (
            <button className="btn danger" disabled={del.isPending}
              onClick={() => { if (window.confirm(`Delete organization "${o.name}"? This cannot be undone.`)) del.mutate(); }}>
              <Trash2 size={16} />Delete
            </button>
          )}
        </div>
      </div>

      {projects.isLoading ? <SkeletonRows n={3} /> : projects.error ? (
        <ErrorBox error={projects.error} />
      ) : sharedProjects.length > 0 && (
        <section className="stack" style={{ marginBottom: "var(--space-5)" }}>
          <h2 className="card-title">Shared projects</h2>
          <div className="grid grid-3">
            {sharedProjects.map((p: Project) => (
              <Link key={p.project_id} to={`/projects/${p.project_id}`} className="card stack" style={{ gap: "var(--space-2)", color: "var(--text)", textDecoration: "none" }}>
                <b className="truncate" style={{ display: "block" }}>{p.title}</b>
                <div className="xs muted tnum">{p.document_count ?? 0} documents · {p.chat_count ?? 0} chats</div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="stack">
        <div className="row between">
          <h2 className="card-title" style={{ margin: 0 }}>Members ({members.length})</h2>
          {canManage && <button className="btn sm" onClick={() => setInviting(true)}><UserPlus size={14} />Add member</button>}
        </div>
        {members.length === 0 ? (
          <Empty icon={<Building2 size={28} />} title="No members">This organization has no members yet.</Empty>
        ) : (
          <MembersTable orgId={orgId} members={members} myRole={myRole} />
        )}
      </section>

      {renaming && (
        <Dialog title="Rename organization" onClose={() => setRenaming(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (name.trim()) rename.mutate(); }}>
            <ErrorBox error={rename.error} />
            <Field label="Name"><input className="input" autoFocus required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn ghost" onClick={() => setRenaming(false)}>Cancel</button>
              <button className="btn primary" disabled={!name.trim() || rename.isPending}>Save</button>
            </div>
          </form>
        </Dialog>
      )}
      {inviting && <InviteMemberDialog orgId={orgId} onClose={() => setInviting(false)} />}
      {creatingProject && <NewSharedProjectDialog orgId={orgId} onClose={() => setCreatingProject(false)} />}
    </div>
  );
}

export default function OrgsPage() {
  const flags = useSydneyFlags();
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();

  const orgs = useQuery({
    queryKey: ["orgs"],
    queryFn: async () => (await sydneyApi.listOrgs()).orgs ?? [],
    enabled: flags.on("sydney_orgs_v1"),
  });

  if (!flags.loading && !flags.on("sydney_orgs_v1")) {
    return (
      <div className="page">
        <Empty icon={<Building2 size={28} />} title="Organizations unavailable">
          This feature is not enabled on this server.
        </Empty>
      </div>
    );
  }

  if (selected) return <OrgDetail orgId={selected} onBack={() => setSelected(null)} />;

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Organizations</h1>
          <p className="page-sub">Group members and share projects with your team.</p>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={16} />New organization</button>
      </div>

      {orgs.isLoading || flags.loading ? <SkeletonRows n={5} /> : orgs.error ? (
        <div className="stack" style={{ maxWidth: 560 }}>
          <ErrorBox error={orgs.error} />
          <div><button className="btn sm" onClick={() => orgs.refetch()}>Try again</button></div>
        </div>
      ) : !orgs.data?.length ? (
        <Empty icon={<Building2 size={28} />} title="No organizations yet">Create one to share projects with teammates.</Empty>
      ) : (
        <div className="grid grid-3">
          {orgs.data.map((o) => (
            <button key={o.org_id} className="card stack" style={{ gap: "var(--space-2)", textAlign: "left", cursor: "pointer" }}
              onClick={() => setSelected(o.org_id)}>
              <b className="truncate" style={{ display: "block" }}>{o.name}</b>
              <div className="row" style={{ gap: "var(--space-2)" }}>
                <RoleBadge role={o.my_role ?? o.role} />
                <span className="xs faint">{o.created_at ? fmtDate(o.created_at) : ""}</span>
              </div>
            </button>
          ))}
        </div>
      )}
      {creating && <NewOrgDialog onClose={() => setCreating(false)} onCreated={(orgId) => { qc.invalidateQueries({ queryKey: ["orgs"] }); toast("Organization created"); setSelected(orgId); }} />}
    </div>
  );
}
