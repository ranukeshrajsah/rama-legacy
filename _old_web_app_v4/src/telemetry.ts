// Fire-and-forget client telemetry -> POST /api/logs/event (never breaks UI).
export function track(category: string, action: string, detail = "", path = "") {
  try {
    const csrf = document.cookie.match(/rama_csrf=([^;]+)/)?.[1] ?? "";
    fetch("/api/logs/event", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": decodeURIComponent(csrf) },
      body: JSON.stringify({ category, action, detail, path: path || location.pathname }),
      keepalive: true,
    }).catch(() => {});
  } catch { /* ignore */ }
}
