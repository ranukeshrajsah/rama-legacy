import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Bot, Brain, Building2, Cpu, FileText, FlaskConical, LayoutDashboard, Library, LogOut, Menu, FolderKanban, MessageSquare, Moon, Network, Radar, Rocket, ScrollText, Settings as SettingsIcon, Share2, ShieldCheck, Sun, Workflow } from "lucide-react";
import { api } from "./api";
import { track } from "./telemetry";
import { AuthProvider, useAuth } from "./auth";
import { ErrorBoundary, SkeletonRows, ToastProvider } from "./ui";
import LoginPage from "./pages/Login";
import ChatPage from "./pages/Chat";
import HomePage from "./pages/Home";
import { CommandPalette } from "./components/CommandPalette";
import { useSydneyFlags } from "./hooks/useSydneyFlags";
import { useV4Health } from "./lib/v4Api";
import { NotificationBell } from "./components/notifications/NotificationBell";
const KnowledgePage = lazy(() => import("./pages/Knowledge"));
const ModelsPage = lazy(() => import("./pages/Models"));
const EvalPage = lazy(() => import("./pages/Eval"));
const AdminPage = lazy(() => import("./pages/Admin"));
const SettingsPage = lazy(() => import("./pages/Settings"));
const LogsPage = lazy(() => import("./pages/Logs"));
const ProjectsPage = lazy(() => import("./pages/Projects"));
const ProjectDetailPage = lazy(() => import("./pages/ProjectDetail"));
const CanvasPage = lazy(() => import("./pages/Canvas"));
const OrgsPage = lazy(() => import("./pages/Orgs"));
const MissionsPage = lazy(() => import("./pages/Missions"));
const AgentRunsPage = lazy(() => import("./pages/AgentRuns"));
const ResearchPage = lazy(() => import("./pages/Research"));
const KnowledgeGraphPage = lazy(() => import("./pages/KnowledgeGraph"));
const MonitorsPage = lazy(() => import("./pages/Monitors"));
const MemoryPage = lazy(() => import("./pages/Memory"));
const WorkflowsPage = lazy(() => import("./pages/Workflows"));
const ReportsPage = lazy(() => import("./pages/Reports"));

export type Theme = "light" | "dark" | "system";

function applyTheme(theme: Theme) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function useTheme(): [Theme, (t: Theme) => void] {
  const { user } = useAuth();
  const qc = useQueryClient();
  const prefs = useQuery({
    queryKey: ["prefs"], enabled: !!user,
    queryFn: () => api<Record<string, unknown>>("/api/account/preferences"),
  });
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    const t = prefs.data?.theme as string | undefined;  // legacy values: "dark" (default) | "light" | "auto"
    if (t === "light" || t === "dark") setTheme(t);
    else if (t === "auto" || t === "system") setTheme("system");
  }, [prefs.data]);
  useEffect(() => {
    applyTheme(theme);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => theme === "system" && applyTheme("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [theme]);
  return [theme, (t) => {
    setTheme(t);
    if (user) api<Record<string, unknown>>("/api/account/preferences", { method: "PATCH", body: { theme: t === "system" ? "auto" : t } })
      .then((d) => qc.setQueryData(["prefs"], d)).catch(() => {});
  }];
}

function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const flags = useSydneyFlags();
  const v4 = useV4Health();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const initials = (user?.first_name?.[0] ?? user?.username[0] ?? "?").toUpperCase();
  const nav = (to: string, icon: ReactNode, label: string) => (
    <NavLink to={to} className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}>{icon}{label}</NavLink>
  );
  return (
    <div className="shell">
      <aside className={`sidebar${open ? " open" : ""}`} aria-label="Main navigation">
        <div className="brand">
          <img src="/favicon.svg" width={28} height={28} alt="" />
          <div><div className="brand-name">Rama</div><div className="brand-tag">Grounded research</div></div>
        </div>
        <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? " active" : ""}`}><LayoutDashboard size={17} />Home</NavLink>
        {nav("/chat", <MessageSquare size={17} />, "Chat")}
        {nav("/knowledge", <Library size={17} />, "Library")}
        {nav("/projects", <FolderKanban size={17} />, "Projects")}
        {flags.on("sydney_orgs_v1") && nav("/orgs", <Building2 size={17} />, "Organizations")}
        {nav("/canvas", <Network size={17} />, "Canvas")}
        {v4.available && nav("/missions", <Rocket size={17} />, "Missions")}
        {v4.available && nav("/agents", <Bot size={17} />, "Agents")}
        {v4.available && <div className="nav-section">V4</div>}
        {v4.available && nav("/research", <FlaskConical size={17} />, "Research")}
        {v4.available && nav("/graph", <Share2 size={17} />, "Knowledge graph")}
        {v4.available && nav("/memory", <Brain size={17} />, "Memory")}
        {v4.available && nav("/monitors", <Radar size={17} />, "Monitors")}
        {v4.available && nav("/workflows", <Workflow size={17} />, "Workflows")}
        {v4.available && nav("/reports", <FileText size={17} />, "Reports")}
        {user?.is_admin && <>
          <div className="nav-section">Administration</div>
          {nav("/models", <Cpu size={17} />, "Models")}
          {nav("/evaluation", <BarChart3 size={17} />, "Evaluation")}
          {nav("/admin", <ShieldCheck size={17} />, "Users & trust")}
        </>}
        <div className="sidebar-foot">
          {nav("/settings", <SettingsIcon size={17} />, "Settings")}
          {user?.is_admin && nav("/logs", <ScrollText size={17} />, "Logs")}
          <div className="row between">
            <div className="who"><div className="avatar">{initials}</div><span>{user?.username}</span></div>
            <div className="row" style={{ gap: 0 }}>
              <NotificationBell />
              <button className="btn ghost icon sm" aria-label={dark ? "Use light theme" : "Use dark theme"}
                onClick={() => setTheme(dark ? "light" : "dark")} title={`Theme: ${theme}`}>
                {dark ? <Sun size={16} /> : <Moon size={16} />}
              </button>
              <button className="btn ghost icon sm" aria-label="Sign out" onClick={logout} title="Sign out"><LogOut size={16} /></button>
            </div>
          </div>
        </div>
      </aside>
      <div className={`scrim${open ? " open" : ""}`} onClick={() => setOpen(false)} />
      <main className="main">
        <div className="topbar">
          <button className="btn ghost icon" aria-label="Open navigation" onClick={() => setOpen(true)}><Menu size={20} /></button>
          <img src="/favicon.svg" width={22} height={22} alt="" />
          <span className="brand-name">Rama</span>
          <div style={{ marginLeft: "auto" }}><NotificationBell /></div>
        </div>
        {children}
      </main>
      <nav className="tabbar" aria-label="Quick navigation">
        <NavLink to="/chat" className={({ isActive }) => (isActive ? "active" : "")}><MessageSquare size={20} />Chat</NavLink>
        <NavLink to="/knowledge" className={({ isActive }) => (isActive ? "active" : "")}><Library size={20} />Library</NavLink>
        <NavLink to="/projects" className={({ isActive }) => (isActive ? "active" : "")}><FolderKanban size={20} />Projects</NavLink>
        <button type="button" onClick={() => setOpen(true)} aria-label="More navigation"><Menu size={20} />More</button>
      </nav>
    </div>
  );
}

function OrgsRoute() {
  const flags = useSydneyFlags();
  if (flags.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!flags.on("sydney_orgs_v1")) return <Navigate to="/chat" replace />;
  return <OrgsPage />;
}

function V4Route({ children }: { children: ReactNode }) {
  const v4 = useV4Health();
  if (v4.loading) return <div className="page"><SkeletonRows n={6} /></div>;
  if (!v4.available) return <Navigate to="/chat" replace />;
  return <>{children}</>;
}

function Routed() {
  const location = useLocation();
  useEffect(() => { track("ui", "navigate", "", location.pathname); }, [location.pathname]);
  const { user, loading } = useAuth();
  if (loading) return <div className="auth-panel" style={{ minHeight: "100dvh" }}><div className="pulse" /></div>;
  if (!user) return <Routes><Route path="*" element={<LoginPage />} /></Routes>;
  const admin = (el: ReactNode) => user.is_admin ? el : <Navigate to="/chat" replace />;
  return (
    <Shell>
      <CommandPalette isAdmin={!!user.is_admin} />
      <ErrorBoundary><Suspense fallback={<div className="page"><SkeletonRows n={6} /></div>}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/chat" element={<ChatPage />} />
        <Route path="/chat/:conversationId" element={<ChatPage />} />
        <Route path="/knowledge" element={<KnowledgePage />} />
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
        <Route path="/projects/:projectId/canvas" element={<CanvasPage />} />
        <Route path="/orgs" element={<OrgsRoute />} />
        <Route path="/canvas" element={<CanvasPage />} />
        <Route path="/missions" element={<V4Route><MissionsPage /></V4Route>} />
        <Route path="/missions/:missionId" element={<V4Route><MissionsPage /></V4Route>} />
        <Route path="/agents" element={<V4Route><AgentRunsPage /></V4Route>} />
        <Route path="/research" element={<V4Route><ResearchPage /></V4Route>} />
        <Route path="/graph" element={<V4Route><KnowledgeGraphPage /></V4Route>} />
        <Route path="/memory" element={<V4Route><MemoryPage /></V4Route>} />
        <Route path="/monitors" element={<V4Route><MonitorsPage /></V4Route>} />
        <Route path="/workflows" element={<V4Route><WorkflowsPage /></V4Route>} />
        <Route path="/reports" element={<V4Route><ReportsPage /></V4Route>} />
        <Route path="/models" element={admin(<ModelsPage />)} />
        <Route path="/evaluation" element={admin(<EvalPage />)} />
        <Route path="/admin" element={admin(<AdminPage />)} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/logs" element={admin(<LogsPage />)} />
        <Route path="*" element={<Navigate to="/chat" replace />} />
      </Routes>
      </Suspense></ErrorBoundary>
    </Shell>
  );
}

export default function App() {
  useEffect(() => applyTheme("system"), []);
  return <ToastProvider><AuthProvider><Routed /></AuthProvider></ToastProvider>;
}
