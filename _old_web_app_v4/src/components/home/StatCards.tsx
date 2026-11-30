import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell, Briefcase, type LucideIcon } from "lucide-react";
import { sydneyApi, sydneyJobsApi } from "../../lib/sydneyApi";
import { Skeleton } from "../../ui";

export function StatCard({
  icon: Icon,
  label,
  value,
  note,
  to,
  loading,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  note?: string;
  to?: string;
  loading?: boolean;
}) {
  const inner = (
    <div className="card kpi v4-kpi">
      <span className="kpi-label row" style={{ gap: "var(--space-1)" }}><Icon size={12} />{label}</span>
      <span className="kpi-value tnum">{loading ? "…" : value}</span>
      {note && <span className="kpi-note">{note}</span>}
    </div>
  );
  return to
    ? <Link to={to} style={{ textDecoration: "none", color: "inherit", display: "block" }}>{inner}</Link>
    : inner;
}

// Shares the ["sydney", "notifications"] query cache with NotificationBell.
export function NotificationsStatCard({ enabled }: { enabled: boolean }) {
  const q = useQuery({
    queryKey: ["sydney", "notifications"],
    queryFn: () => sydneyApi.listNotifications(),
    enabled,
    staleTime: 30_000,
    retry: 1,
  });
  const unread = q.data?.unread_count
    ?? q.data?.notifications.filter((n) => !n.read).length;
  return (
    <StatCard
      icon={Bell}
      label="Unread notifications"
      value={unread != null ? String(unread) : "—"}
      loading={enabled && q.isLoading}
      note={enabled ? "Latest from the notification bell" : "Notifications are turned off"}
    />
  );
}

const DONE_STATUSES = new Set(["completed", "complete", "succeeded", "success", "done", "failed", "cancelled", "canceled"]);

// GET /api/sydney/jobs is admin-only and flag-gated (sydney_jobs_v1): render
// nothing unless the request actually succeeds — 403/404 hide the card.
export function PendingJobsCard({ enabled }: { enabled: boolean }) {
  const q = useQuery({
    queryKey: ["sydney", "jobs"],
    queryFn: () => sydneyJobsApi.listJobs(),
    enabled,
    retry: false,
    staleTime: 15_000,
  });

  if (!enabled || q.isLoading || q.error || !q.data || q.data.enabled === false) return null;

  const jobs = q.data.jobs ?? [];
  const pending = jobs.filter((j) => !DONE_STATUSES.has(String(j.status ?? "").toLowerCase()));
  const running = pending.filter((j) => ["running", "processing", "retrying"].includes(String(j.status ?? "").toLowerCase())).length;
  const queueDepth = typeof q.data.queue_depth === "number" ? q.data.queue_depth : pending.length;

  return (
    <div className="card stack v4-panel">
      <h2 className="card-title"><Briefcase size={16} />Background jobs</h2>
      {q.isLoading ? <Skeleton h={32} /> : (
        <>
          <div className="row" style={{ gap: "var(--space-3)", alignItems: "baseline" }}>
            <span className="kpi-value tnum">{pending.length}</span>
            <span className="small muted">pending</span>
          </div>
          <span className="kpi-note">
            {running} running{queueDepth !== pending.length ? ` · queue depth ${queueDepth}` : ""}
            {jobs.length ? ` · ${jobs.length} total` : ""}
          </span>
        </>
      )}
    </div>
  );
}
