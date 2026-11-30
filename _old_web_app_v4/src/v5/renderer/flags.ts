// V5 WP-07 — flag plumbing for the structured renderer.
//
// Source of truth: GET /api/v5/flags (rama-platform backend, auth-gated)
// returns { flags: { "v5.structured_renderer": { enabled: bool, ... } } }.
// Flags gate *feature availability only* — never authorization.
//
// Dev overrides via localStorage (both are documented escape hatches; the
// server flag remains authoritative when neither is set):
//   localStorage["rama.v5.structured_renderer"] = "on"  → force ON
//   localStorage["rama.v5.structured_renderer"] = "off" → force OFF
// Overrides exist so the renderer can be exercised before the backend flag
// is flipped, and killed instantly without a redeploy.

import { useQuery } from "@tanstack/react-query";
import { api } from "../../api";

export const V5_STRUCTURED_RENDERER_FLAG = "v5.structured_renderer";
const LS_KEY = "rama.v5.structured_renderer";

interface V5FlagEntry {
  enabled?: boolean;
  [k: string]: unknown;
}

interface V5FlagsResponse {
  flags?: Record<string, V5FlagEntry>;
  schema_version?: string;
}

function lsOverride(): boolean | null {
  try {
    const v = window.localStorage.getItem(LS_KEY);
    if (v === "on" || v === "1" || v === "true") return true;
    if (v === "off" || v === "0" || v === "false") return false;
  } catch {
    /* storage unavailable (SSR/tests) */
  }
  return null;
}

/** Effective state of a single V5 flag. While the flags query is loading
 *  (or the endpoint is absent on an older backend) the flag reads as OFF —
 *  the V4 markdown path stays the default until the server confirms. */
export function useV5Flag(key: string): { loading: boolean; enabled: boolean } {
  const q = useQuery({
    queryKey: ["v5-flags"],
    queryFn: () => api<V5FlagsResponse>("/api/v5/flags"),
    staleTime: 60_000,
    retry: false,
  });
  const override = lsOverride();
  const entry = q.data?.flags?.[key];
  const enabled = override ?? entry?.enabled === true;
  return { loading: q.isLoading, enabled };
}

/** Convenience hook for the WP-07 renderer flag. */
export function useV5StructuredRenderer() {
  return useV5Flag(V5_STRUCTURED_RENDERER_FLAG);
}
