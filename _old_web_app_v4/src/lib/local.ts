// Per-browser helpers. Every read and write is guarded: storage can be blocked or full.
export function readJson<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
export function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

// Developer statistics under answers. Off by default; set in Settings.
export const DEV_STATS_KEY = "rama.devStats.v1";
export const devStatsOn = () => readJson<boolean>(DEV_STATS_KEY, false);

// STOPGAP: project -> collection references, kept in this browser only.
// The backend has no endpoint for this yet. Replace with a server-side
// reference list when it exists; the call sites read through these helpers only.
export const REFS_KEY = "rama.projectRefs.v1";
export const getProjectRefs = (): Record<string, string[]> => readJson<Record<string, string[]>>(REFS_KEY, {});
export function setProjectRefs(projectId: string, collectionIds: string[]) {
  writeJson(REFS_KEY, { ...getProjectRefs(), [projectId]: collectionIds });
}
