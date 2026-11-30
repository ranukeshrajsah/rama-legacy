import { Link } from "react-router-dom";
import { FolderKanban, Library, MessageSquare, Network, type LucideIcon } from "lucide-react";

type Action = { to: string; label: string; hint: string; icon: LucideIcon };

const ACTIONS: Action[] = [
  { to: "/chat", label: "New chat", hint: "Start a grounded research conversation", icon: MessageSquare },
  { to: "/projects", label: "New project", hint: "Group chats, documents and notes", icon: FolderKanban },
  { to: "/canvas", label: "Open canvas", hint: "Work with the research canvas", icon: Network },
  { to: "/knowledge", label: "Library", hint: "Browse collections and documents", icon: Library },
];

// V4 quick-action cards: pale accent icon chip, low-contrast warm surface,
// quiet hover (see src/styles/v4.css .v4-action).
export function QuickActions() {
  return (
    <div className="grid grid-4 v4-quick-actions">
      {ACTIONS.map(({ to, label, hint, icon: Icon }) => (
        <Link key={to} to={to} className="v4-action">
          <span className="v4-action-head">
            <span className="v4-action-icon"><Icon size={16} strokeWidth={1.75} /></span>
            <b className="v4-action-label">{label}</b>
          </span>
          <span className="v4-action-hint">{hint}</span>
        </Link>
      ))}
    </div>
  );
}
