// RelatedSourcesDrawer — OWIS "Related sources found on internet" disclosure.
// Spec: docs/v4/packages/openweb_owis/07_UX_DESIGN/RELATED_SOURCES_DRAWER_SPEC.md
//       docs/v4/packages/openweb_owis/08_REFERENCE_CODE/typescript/
//
// Rules enforced here:
//  - Collapsed by default; attached to the answer (render per-turn, not global).
//  - Never fabricates cards: empty `sources` + no error → renders nothing.
//  - Search failure → "Internet search unavailable" + retry, no fake results.
//  - Snippet-only / partial / blocked / failed fetch states stay visible.
//  - a11y: semantic <button aria-expanded aria-controls>, Escape closes and
//    restores focus to the toggle, external links are safe (http/https only,
//    rel="noopener noreferrer"), list scrolls independently.

import { useCallback, useId, useRef, useState } from "react";
import {
  BookOpen, Check, ChevronDown, Copy, ExternalLink, Globe,
  History, Newspaper, RefreshCw, SearchX,
} from "lucide-react";
import { useToast } from "../../ui";
import { isV4Unavailable, v4Api, type V4RelatedSource } from "../../lib/v4Api";

// ---------------------------------------------------------------------------
// Types + normalization (accepts v4 SearchResult / RamaWebSource / loose JSON)
// ---------------------------------------------------------------------------

export interface RelatedSource {
  id: string;
  title: string;
  url: string;
  publisher?: string;
  domain?: string;
  snippet?: string;
  publishedAt?: string;
  updatedAt?: string;
  retrievedAt?: string;
  sourceType?: string;
  fetchStatus?: string;
  contentStatus?: string;
  provider?: string;
  relevanceReasons?: string[];
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

/** Normalize any backend-ish source record into the drawer's RelatedSource. */
export function normalizeRelatedSource(raw: Record<string, unknown>, index = 0): RelatedSource | null {
  const url = str(raw.url) ?? str(raw.canonical_url) ?? str(raw.final_url);
  if (!url) return null;
  const domain = str(raw.domain) ?? domainOf(url);
  const publisher = str(raw.publisher) ?? str(raw.author);
  return {
    id: str(raw.id) ?? str(raw.source_id) ?? str(raw.source_version_id) ?? `${domain}-${index}`,
    title: str(raw.title) ?? domain ?? url,
    url,
    publisher,
    domain,
    snippet: str(raw.snippet) ?? str(raw.description),
    publishedAt: str(raw.publishedAt) ?? str(raw.published_at) ?? undefined,
    updatedAt: str(raw.updatedAt) ?? str(raw.updated_at) ?? undefined,
    retrievedAt: str(raw.retrievedAt) ?? str(raw.retrieved_at) ?? str(raw.captured_at),
    sourceType: str(raw.sourceType) ?? str(raw.source_type),
    fetchStatus: str(raw.fetchStatus) ?? str(raw.fetch_status),
    contentStatus: str(raw.contentStatus) ?? str(raw.content_status),
    provider: str(raw.provider),
    relevanceReasons: Array.isArray(raw.relevanceReasons)
      ? (raw.relevanceReasons as unknown[]).filter((x): x is string => typeof x === "string")
      : Array.isArray(raw.relevance_reasons)
        ? (raw.relevance_reasons as unknown[]).filter((x): x is string => typeof x === "string")
        : undefined,
  };
}

export function normalizeRelatedSources(raw: unknown): RelatedSource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r, i) => (r && typeof r === "object" ? normalizeRelatedSource(r as Record<string, unknown>, i) : null))
    .filter((s): s is RelatedSource => !!s);
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Only allow http(s) navigation — everything else is inert. */
export function safeExternalUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

function sourceTypeLabel(s: RelatedSource): string | null {
  const t = (s.sourceType ?? "").toLowerCase();
  switch (t) {
    case "news": case "feed": return "News";
    case "dataset": case "market_data": return "Dataset";
    case "scholarly": return "Research";
    case "government": case "official": return "Official";
    case "archive": return "Historical";
    case "webpage": return "Primary";
    default: return null;
  }
}

function fetchStatusLabel(s: RelatedSource): { label: string; tone: "ok" | "warn" | "bad" | "muted" } | null {
  const f = (s.fetchStatus ?? "").toLowerCase();
  const c = (s.contentStatus ?? "").toLowerCase();
  if (f === "failed" || c === "failed") return { label: "Fetch failed", tone: "bad" };
  if (f === "blocked" || c === "blocked") return { label: "Blocked", tone: "warn" };
  if (c === "snippet_only" || f === "metadata_only") return { label: "Snippet only", tone: "muted" };
  if (c === "partial" || f === "partial") return { label: "Partial", tone: "warn" };
  return null; // "fetched" needs no badge — it is the expected state
}

function fmtTime(v?: string): string | null {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function fmtRel(v?: string): string | null {
  if (!v) return null;
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export interface RelatedSourcesDrawerProps {
  sources: RelatedSource[] | V4RelatedSource[] | Record<string, unknown>[];
  /** ISO timestamp of the search; shown in the status row. */
  searchedAt?: string;
  /** True when provider coverage was incomplete. */
  partial?: boolean;
  /** Provider names that contributed (status row). */
  providers?: string[];
  /** Set when the search itself failed — renders the error state instead. */
  error?: string | null;
  /** Called by the footer "Refresh" action; omit to hide the button. */
  onRefresh?: () => void;
  /** Called by "Search details"; omit to hide the button. */
  onSearchDetails?: () => void;
  /** Mission to attach "Save" actions to (POST /api/v4/missions/{id}/sources). */
  missionId?: string;
  /** Optional controlled open state. */
  defaultOpen?: boolean;
}

export function RelatedSourcesDrawer({
  sources: rawSources,
  searchedAt,
  partial,
  providers,
  error,
  onRefresh,
  onSearchDetails,
  missionId,
  defaultOpen = false,
}: RelatedSourcesDrawerProps) {
  const sources = normalizeRelatedSources(rawSources);
  const toast = useToast();
  const [open, setOpen] = useState(defaultOpen);
  const [preview, setPreview] = useState<RelatedSource | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const listId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const previewCloseRef = useRef<HTMLButtonElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    // Restore focus to the disclosure toggle (a11y: focus restore).
    requestAnimationFrame(() => toggleRef.current?.focus());
  }, []);

  // Spec: no sources and no error → no drawer at all (never fabricate).
  // (After all hooks — early returns must not skip hook calls.)
  if (!error && sources.length === 0) return null;

  const onToggleKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      close();
    }
  };

  const copyCitation = async (s: RelatedSource) => {
    const parts = [
      s.publisher ?? s.domain,
      `"${s.title}"`,
      s.url,
      s.publishedAt ? `Published ${fmtTime(s.publishedAt)}` : null,
      `Retrieved ${fmtRel(s.retrievedAt) ?? "unknown"}`,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(parts.join(" — "));
      toast("Citation copied", "info");
    } catch {
      toast("Could not copy citation", "error");
    }
  };

  const saveToMission = async (s: RelatedSource) => {
    if (!missionId) return;
    try {
      await v4Api.saveMissionSource(missionId, {
        id: s.id,
        title: s.title,
        url: s.url,
        publisher: s.publisher,
        domain: s.domain,
        snippet: s.snippet,
        published_at: s.publishedAt,
        retrieved_at: s.retrievedAt,
        source_type: s.sourceType,
        fetch_status: s.fetchStatus,
      });
      setSavedIds((prev) => new Set(prev).add(s.id));
      toast("Source saved to mission", "info");
    } catch (e) {
      toast(isV4Unavailable(e) ? "Saving sources is unavailable" : (e instanceof Error ? e.message : "Save failed"), "error");
    }
  };

  const searchedLabel = fmtTime(searchedAt) ?? (searchedAt ? searchedAt : null);
  const statusBits: string[] = [];
  if (searchedLabel) statusBits.push(`Searched ${searchedLabel}`);
  if (providers?.length) statusBits.push(`via ${providers.join(", ")}`);
  if (partial) statusBits.push("some providers returned incomplete results");

  return (
    <section
      className="v4-rsd"
      aria-label="Related sources found on internet"
      onKeyDown={onToggleKey}
    >
      <button
        ref={toggleRef}
        type="button"
        className="v4-rsd-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <Globe size={15} aria-hidden="true" className="v4-rsd-globe" />
        <span className="v4-rsd-title">
          {error ? "Internet search unavailable" : "Related sources found on internet"}
        </span>
        {!error && <span className="v4-rsd-count">{sources.length}</span>}
        {error && <SearchX size={14} aria-hidden="true" />}
        <ChevronDown
          size={15}
          aria-hidden="true"
          className={`v4-rsd-chevron${open ? " open" : ""}`}
        />
      </button>

      {open && (
        <div id={listId} className="v4-rsd-panel" role="region" aria-label="Related sources list">
          {error ? (
            <div className="v4-rsd-empty" role="alert">
              <p className="v4-rsd-empty-title">Internet search unavailable</p>
              <p className="v4-rsd-empty-sub">
                {error} No sources were retrieved for this answer.
              </p>
              {onRefresh && (
                <button type="button" className="btn ghost sm" onClick={onRefresh}>
                  <RefreshCw size={13} /> Retry search
                </button>
              )}
            </div>
          ) : (
            <>
              {(statusBits.length > 0 || partial) && (
                <div className="v4-rsd-status" role="status">
                  {statusBits.join(" · ")}
                  {partial && <span className="v4-rsd-partial">Partial coverage</span>}
                </div>
              )}

              <ul className="v4-rsd-list">
                {sources.map((s) => {
                  const href = safeExternalUrl(s.url);
                  const typeLabel = sourceTypeLabel(s);
                  const fetch = fetchStatusLabel(s);
                  const retrieved = fmtRel(s.retrievedAt);
                  const published = fmtRel(s.publishedAt) ?? fmtTime(s.publishedAt);
                  return (
                    <li key={s.id} className="v4-rsd-item">
                      <div className="v4-rsd-item-main">
                        <div className="v4-rsd-item-head">
                          {href ? (
                            <a
                              className="v4-rsd-item-title"
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {s.title}
                            </a>
                          ) : (
                            <span className="v4-rsd-item-title">{s.title}</span>
                          )}
                          <span className="v4-rsd-badges">
                            {typeLabel && <span className="v4-rsd-badge">{typeLabel}</span>}
                            {fetch && (
                              <span className={`v4-rsd-badge v4-rsd-badge-${fetch.tone}`}>{fetch.label}</span>
                            )}
                          </span>
                        </div>
                        <div className="v4-rsd-item-pub">
                          {s.publisher ?? s.domain ?? domainOf(s.url)}
                          {s.provider ? ` · via ${s.provider}` : ""}
                        </div>
                        {s.snippet && <p className="v4-rsd-item-snippet">{s.snippet}</p>}
                        <div className="v4-rsd-item-meta">
                          {published && <span>Published {published}</span>}
                          {retrieved && <span>Retrieved {retrieved}</span>}
                          {s.relevanceReasons?.[0] && (
                            <span className="v4-rsd-why">Why relevant: {s.relevanceReasons[0]}</span>
                          )}
                        </div>
                      </div>
                      <div className="v4-rsd-item-actions" role="group" aria-label={`Actions for ${s.title}`}>
                        {href && (
                          <>
                            <button
                              type="button"
                              className="btn ghost sm"
                              title="Open in browser"
                              aria-label={`Open ${s.title} in a new tab`}
                              onClick={() => window.open(href, "_blank", "noopener,noreferrer")}
                            >
                              <ExternalLink size={13} /> Open
                            </button>
                            <button
                              type="button"
                              className="btn ghost sm"
                              title="Preview source"
                              aria-label={`Preview ${s.title}`}
                              onClick={() => setPreview(s)}
                            >
                              <BookOpen size={13} /> Preview
                            </button>
                          </>
                        )}
                        {missionId && (
                          <button
                            type="button"
                            className="btn ghost sm"
                            disabled={savedIds.has(s.id)}
                            title={savedIds.has(s.id) ? "Saved to mission" : "Save to mission"}
                            onClick={() => saveToMission(s)}
                          >
                            {savedIds.has(s.id) ? <Check size={13} /> : <Copy size={13} />}
                            {savedIds.has(s.id) ? "Saved" : "Save"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn ghost sm"
                          title="Copy citation"
                          aria-label={`Copy citation for ${s.title}`}
                          onClick={() => copyCitation(s)}
                        >
                          <Copy size={13} /> Cite
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {(onRefresh || onSearchDetails) && (
                <div className="v4-rsd-footer">
                  {onRefresh && (
                    <button type="button" className="btn ghost sm" onClick={onRefresh}>
                      <RefreshCw size={13} /> Refresh
                    </button>
                  )}
                  {onSearchDetails && (
                    <button type="button" className="btn ghost sm" onClick={onSearchDetails}>
                      Search details
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {preview && (
        <div
          className="v4-rsd-preview-backdrop"
          role="presentation"
          onClick={() => { setPreview(null); requestAnimationFrame(() => toggleRef.current?.focus()); }}
        >
          <div
            className="v4-rsd-preview"
            role="dialog"
            aria-modal="true"
            aria-label={`Preview: ${preview.title}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="v4-rsd-preview-head">
              <div>
                <div className="v4-rsd-item-title">{preview.title}</div>
                <div className="v4-rsd-item-pub">
                  {preview.publisher ?? preview.domain ?? domainOf(preview.url)} · {preview.url}
                </div>
              </div>
              <button
                ref={previewCloseRef}
                type="button"
                className="btn ghost sm"
                autoFocus
                aria-label="Close preview"
                onClick={() => { setPreview(null); requestAnimationFrame(() => toggleRef.current?.focus()); }}
              >
                Close
              </button>
            </div>
            {preview.snippet && <p className="v4-rsd-item-snippet">{preview.snippet}</p>}
            <div className="v4-rsd-item-meta">
              {preview.publishedAt && <span>Published {fmtTime(preview.publishedAt)}</span>}
              {preview.retrievedAt && <span>Retrieved {fmtTime(preview.retrievedAt)}</span>}
              {preview.fetchStatus && <span>Status: {preview.fetchStatus.replace(/_/g, " ")}</span>}
            </div>
            <div className="v4-rsd-preview-actions">
              {safeExternalUrl(preview.url) && (
                <a
                  className="btn primary sm"
                  href={safeExternalUrl(preview.url)!}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink size={13} /> Open source
                </a>
              )}
              {missionId && (
                <button
                  type="button"
                  className="btn ghost sm"
                  disabled={savedIds.has(preview.id)}
                  onClick={() => saveToMission(preview)}
                >
                  {savedIds.has(preview.id) ? <Check size={13} /> : <Copy size={13} />}
                  {savedIds.has(preview.id) ? "Saved" : "Save to mission"}
                </button>
              )}
            </div>
            <p className="v4-rsd-preview-note muted">
              Full-page preview is not fetched inline; open the source to read it.
              {preview.fetchStatus === "metadata_only" || preview.contentStatus === "snippet_only"
                ? " Only a snippet was retrieved for this result."
                : ""}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

// Re-export so callers can show "Cached"/"Historical" affordances consistently.
export const relatedSourceIcons = { Globe, Newspaper, History, BookOpen };
