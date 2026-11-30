import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  Info,
  Loader2,
} from "lucide-react";
import {
  sydneyApi,
  SydneyApiError,
  type SydneyNotification,
  type SydneyNotifications,
} from "../../lib/sydneyApi";
import { useSydneyFlags } from "../../hooks/useSydneyFlags";
import { Skeleton, relTime } from "../../ui";

const QUERY_KEY = ["sydney", "notifications"] as const;
const POLL_MS = 30_000;

function iconFor(kind: string): ReactNode {
  switch (kind.toLowerCase()) {
    case "warning":
    case "warn":
      return <AlertTriangle size={15} />;
    case "error":
    case "danger":
    case "critical":
      return <AlertCircle size={15} />;
    case "success":
    case "resolved":
      return <CheckCircle2 size={15} />;
    case "job":
    case "progress":
      return <Loader2 size={15} />;
    default:
      return <Info size={15} />;
  }
}

function notifTime(v?: string | number): string {
  if (v == null || v === "") return "";
  const ms = typeof v === "number" ? v : Date.parse(v);
  if (!Number.isFinite(ms)) return "";
  return relTime(ms);
}

type PanelPos = { top?: number; bottom?: number; left: number };

// Notification bell for the shell topbar / sidebar footer. Hidden entirely
// when the sydney_notifications_v1 flag is off or the endpoint 404s.
export function NotificationBell() {
  const flags = useSydneyFlags();
  const enabled = flags.on("sydney_notifications_v1");
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<PanelPos | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => sydneyApi.listNotifications(),
    enabled,
    refetchInterval: POLL_MS,
    retry: 1,
  });

  const notFound =
    query.error instanceof SydneyApiError && query.error.status === 404;
  const hidden = !enabled || notFound;

  const markRead = useMutation({
    mutationFn: (id: string) => sydneyApi.markNotificationRead(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const prev = queryClient.getQueryData<SydneyNotifications>(QUERY_KEY);
      queryClient.setQueryData<SydneyNotifications>(QUERY_KEY, (d) =>
        d
          ? {
              ...d,
              notifications: d.notifications.map((n) =>
                n.id === id ? { ...n, read: true } : n,
              ),
              unread_count: Math.max(0, d.unread_count - 1),
            }
          : d,
      );
      return { prev };
    },
    onError: (_e, _id, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(QUERY_KEY, ctx.prev);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const markAll = useMutation({
    mutationFn: () => sydneyApi.markAllNotificationsRead(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const prev = queryClient.getQueryData<SydneyNotifications>(QUERY_KEY);
      queryClient.setQueryData<SydneyNotifications>(QUERY_KEY, (d) =>
        d
          ? {
              ...d,
              notifications: d.notifications.map((n) => ({ ...n, read: true })),
              unread_count: 0,
            }
          : d,
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) queryClient.setQueryData(QUERY_KEY, ctx.prev);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
  });

  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) btnRef.current?.focus();
  };

  const openPanel = () => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(340, window.innerWidth - 16);
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      // Open upward when there isn't room below (sidebar footer sits low).
      const openUp = rect.bottom + 8 + 420 > window.innerHeight && rect.top > 420;
      setPos(
        openUp
          ? { bottom: window.innerHeight - rect.top + 8, left }
          : { top: rect.bottom + 8, left },
      );
    }
    setOpen(true);
  };

  // Focus the panel on open; restore focus to the bell on close.
  useEffect(() => {
    if (open) panelRef.current?.focus();
    else btnRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Close on route change, outside click, Escape, scroll, and resize.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        close(true);
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panelRef.current?.contains(t) && !btnRef.current?.contains(t)) close();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onDown as EventListener);
    window.addEventListener("scroll", onDown as EventListener, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onDown as EventListener);
      window.removeEventListener("scroll", onDown as EventListener, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (open) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  if (hidden) return null;

  const data = query.data;
  const notifications = data?.notifications ?? [];
  const unread =
    data?.unread_count ?? notifications.filter((n) => !n.read).length;

  const activate = (n: SydneyNotification) => {
    if (!n.read) markRead.mutate(n.id);
    close(true);
    const link = n.link?.trim();
    if (link) {
      if (link.startsWith("/")) {
        navigate(link);
      } else if (/^https?:\/\//i.test(link)) {
        window.open(link, "_blank", "noopener,noreferrer");
      }
    }
  };

  return (
    <div style={{ position: "relative", display: "inline-flex" }}>
      <button
        ref={btnRef}
        type="button"
        className="btn ghost icon sm"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notifications"
        onClick={() => (open ? close(true) : openPanel())}
      >
        <Bell size={16} />
        {unread > 0 && (
          <span
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 2,
              right: 0,
              minWidth: 15,
              height: 15,
              padding: "0 4px",
              borderRadius: 999,
              background: "var(--danger, #d33)",
              color: "#fff",
              fontSize: 10,
              fontWeight: 700,
              lineHeight: "15px",
              textAlign: "center",
              pointerEvents: "none",
            }}
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && pos && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications"
          tabIndex={-1}
          style={{
            position: "fixed",
            ...(pos.top != null ? { top: pos.top } : { bottom: pos.bottom }),
            left: pos.left,
            width: "min(340px, calc(100vw - 16px))",
            maxHeight: "min(420px, calc(100dvh - 24px))",
            display: "flex",
            flexDirection: "column",
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius)",
            boxShadow: "var(--shadow)",
            zIndex: 55,
            outline: "none",
          }}
        >
          <div
            className="row between"
            style={{
              padding: "var(--space-3)",
              borderBottom: "1px solid var(--border)",
              flexShrink: 0,
            }}
          >
            <strong className="small">Notifications</strong>
            <button
              type="button"
              className="btn ghost sm"
              disabled={unread === 0 || markAll.isPending}
              onClick={() => markAll.mutate()}
            >
              <CheckCheck size={14} /> Mark all read
            </button>
          </div>

          <div style={{ overflowY: "auto", minHeight: 0 }}>
            {query.isLoading && (
              <div className="stack" style={{ padding: "var(--space-3)" }}>
                {[0, 1, 2].map((i) => (
                  <Skeleton key={i} h={52} />
                ))}
              </div>
            )}

            {query.isError && !query.isLoading && (
              <div style={{ padding: "var(--space-4)", textAlign: "center" }}>
                <p className="small" style={{ margin: "0 0 var(--space-2)" }}>
                  Couldn’t load notifications.
                </p>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => query.refetch()}
                >
                  Retry
                </button>
              </div>
            )}

            {!query.isLoading && !query.isError && notifications.length === 0 && (
              <div style={{ padding: "var(--space-6)", textAlign: "center" }}>
                <Bell size={20} style={{ color: "var(--text-muted)" }} />
                <p className="small muted" style={{ margin: "var(--space-2) 0 0" }}>
                  No notifications
                </p>
              </div>
            )}

            {!query.isLoading &&
              !query.isError &&
              notifications.slice(0, 50).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => activate(n)}
                  style={{
                    display: "flex",
                    gap: "var(--space-2)",
                    alignItems: "flex-start",
                    width: "100%",
                    textAlign: "left",
                    padding: "var(--space-2) var(--space-3)",
                    background: "transparent",
                    border: "none",
                    borderBottom: "1px solid var(--border)",
                    cursor: "pointer",
                    color: "inherit",
                    font: "inherit",
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      color: "var(--text-muted)",
                      marginTop: 2,
                      flexShrink: 0,
                      display: "inline-flex",
                    }}
                  >
                    {iconFor(n.kind)}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      className="small"
                      style={{
                        display: "block",
                        fontWeight: n.read ? 400 : 600,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {n.title || "Notification"}
                    </span>
                    {n.body && (
                      <span
                        className="xs muted"
                        style={{
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {n.body}
                      </span>
                    )}
                    {notifTime(n.created_at) && (
                      <span className="xs faint">{notifTime(n.created_at)}</span>
                    )}
                  </span>
                  {!n.read && (
                    <span
                      aria-label="Unread"
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: "var(--accent)",
                        flexShrink: 0,
                        marginTop: 6,
                      }}
                    />
                  )}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
