import { useQuery } from "@tanstack/react-query";
import { FolderKanban, Library } from "lucide-react";
import { api, type Collection } from "../api";
import { useAuth } from "../auth";
import { sydneyApi, type Project } from "../lib/sydneyApi";
import { useSydneyFlags } from "../hooks/useSydneyFlags";
import { QuickActions } from "../components/home/QuickActions";
import { RecentProjects } from "../components/home/RecentProjects";
import { NotificationsStatCard, PendingJobsCard, StatCard } from "../components/home/StatCards";

function greeting(): string {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

function today(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export default function HomePage() {
  const { user } = useAuth();
  const flags = useSydneyFlags();
  const name = user?.first_name || user?.username || "there";

  const projects = useQuery({
    queryKey: ["home", "projects"],
    queryFn: async (): Promise<Project[]> => (await sydneyApi.listProjects(false)).projects ?? [],
  });

  const collections = useQuery({
    queryKey: ["collections"],
    queryFn: () => api<Collection[]>("/api/knowledge/collections"),
  });
  const collectionCount = Array.isArray(collections.data) ? collections.data.length : undefined;

  const projectCount = projects.data?.length;
  const notificationsEnabled = flags.on("sydney_notifications_v1");
  const isAdmin = !!user?.is_admin;

  return (
    <div className="page">
      <div className="page-head v4-hero">
        <div>
          <h1 className="v4-hero-title">
            {greeting()}, {name}<em>.</em>
          </h1>
          <p className="v4-hero-sub">{today()} — here's what's happening across your workspace.</p>
          <div className="v4-hero-rule" aria-hidden="true" />
        </div>
      </div>

      <QuickActions />

      <div className="grid grid-3 v4-status-row" style={{ marginTop: "var(--space-4)" }}>
        <StatCard icon={FolderKanban} label="Projects" to="/projects"
          value={projectCount != null ? String(projectCount) : "—"}
          loading={projects.isLoading} note="Active workspaces" />
        <StatCard icon={Library} label="Collections" to="/knowledge"
          value={collectionCount != null ? String(collectionCount) : "—"}
          loading={collections.isLoading} note="Knowledge sources" />
        <NotificationsStatCard enabled={notificationsEnabled} />
      </div>

      {isAdmin ? (
        <div className="grid grid-2" style={{ marginTop: "var(--space-4)" }}>
          <RecentProjects
            projects={projects.data}
            isLoading={projects.isLoading}
            error={projects.error}
            onRetry={() => projects.refetch()}
          />
          <PendingJobsCard enabled={isAdmin} />
        </div>
      ) : (
        <div style={{ marginTop: "var(--space-4)" }}>
          <RecentProjects
            projects={projects.data}
            isLoading={projects.isLoading}
            error={projects.error}
            onRetry={() => projects.refetch()}
          />
        </div>
      )}
    </div>
  );
}
