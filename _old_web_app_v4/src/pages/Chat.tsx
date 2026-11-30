import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeSanitize from "rehype-sanitize";
import { ArrowUp, Check, ChevronLeft, ChevronRight, Copy, Library, PanelLeft, Pencil, PenLine, Plus, RefreshCw, Search, Square, Trash2, X } from "lucide-react";
import { QUESTIONS } from "../welcome";
import { ApiError, api, upload, streamChat, type Collection, type ConversationEntry, type DoneEvent, type Message, type Source, type StreamEvent } from "../api";
import { Dialog, ErrorBox, Field, SkeletonRows, relTime, useToast } from "../ui";
import { SydneyChatExtras } from "../components/sydney/SydneyChatExtras";
import { RelatedSourcesDrawer, normalizeRelatedSources, type RelatedSource } from "../components/v4/RelatedSourcesDrawer";
import { sydneyApi, type ExportFormat } from "../lib/sydneyApi";

import { devStatsOn } from "../lib/local";
import { SpeechControls } from "../components/sydney/SpeechControls";
import { V5AwareAnswer } from "../v5/renderer";

interface Turn {
  key: string;
  question: string;
  answer: string;
  sources: Source[];
  done?: DoneEvent;
  error?: string | null;
  streaming?: boolean;
  phase?: string;
  messageId?: string;
}

export function turnsFromMessages(messages: Message[]): Turn[] {
  const turns: Turn[] = [];
  let pending: string | null = null;
  messages.forEach((m, i) => {
    if (m.role === "user") { pending = m.text; return; }
    if (m.role === "assistant") {
      const d = (m.data ?? {}) as Record<string, unknown>;
      turns.push({
        key: `h${i}`, question: pending ?? m.question ?? "", answer: m.text,
        sources: (d.sources as Source[]) ?? [],
        done: { follow_ups: (d.follow_ups as string[]) ?? [], citations: (d.citations as string[]) ?? [], timings: d.timings, model: d.model, execution_mode: d.execution_mode, word_count: d.word_count as number | undefined, telemetry: d.telemetry as DoneEvent["telemetry"],
          // v4/OWIS web-source payloads persisted with the assistant message.
          web_sources: d.web_sources, related_sources: d.related_sources, v4: d.v4 } as unknown as DoneEvent,
      });
      pending = null;
    }
  });
  if (pending) turns.push({ key: "pending", question: pending, answer: "", sources: [], error: "No answer was saved for this message." });
  return turns;
}

// Q&A records are indexed as "Q: …\nA: …"; the dialog already shows the question as a heading.
export function stripQA(text: string, question?: string | null) {
  if (question && text.startsWith(`Q: ${question}`)) return text.slice(question.length + 3).replace(/^\s*A:\s*/, "");
  return text;
}

const Answer = memo(function Answer({ text, onCite }: { text: string; onCite: (id: string) => void }) {
  const md = useMemo(() => text.replace(/\[(K\d{1,3})\]/g, "[$1](#cite-$1)"), [text]);
  return (
    <div className="answer">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSanitize]}
        components={{
          a: ({ href, children }) => href?.startsWith("#cite-")
            ? <button type="button" className="cite" onClick={() => onCite(href.slice(6))} aria-label={`Source ${href.slice(6)}`}>{href.slice(7)}</button>
            : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
        }}>{md}</ReactMarkdown>
    </div>
  );
});

function CollectionPicker({ collections, selected, setSelected, useKnowledge, setUseKnowledge, loading, error, onRetry }: {
  collections: Collection[]; selected: string[] | null; setSelected: (s: string[] | null) => void;
  useKnowledge: boolean; setUseKnowledge: (v: boolean) => void;
  loading?: boolean; error?: unknown; onRetry?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const ids = selected ?? collections.map((c) => c.collection_id);
  const label = !useKnowledge ? "Model only" : selected === null ? `All knowledge (${collections.length})` : `${ids.length} collection${ids.length === 1 ? "" : "s"}`;
  return (
    <div className="chip-select" ref={ref}>
      <button type="button" className="btn ghost sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}><Library size={14} />{label}</button>
      {open && (
        <div className="popover">
          <label><input type="checkbox" checked={useKnowledge} onChange={(e) => setUseKnowledge(e.target.checked)} />Ground answers in knowledge</label>
          <div style={{ borderTop: "1px solid var(--border)", margin: "var(--space-1) 0" }} />
          {loading && <div className="xs muted" style={{ padding: "var(--space-2)" }}>Loading collections…</div>}
          {error != null && (
            <div className="xs" style={{ padding: "var(--space-2)", color: "var(--danger)" }} role="alert">
              Collections could not be loaded.{onRetry && <> <button type="button" className="btn ghost sm" onClick={onRetry}>Retry</button></>}
            </div>
          )}
          {!loading && error == null && collections.length === 0 && <div className="xs muted" style={{ padding: "var(--space-2)" }}>No collections yet. Add documents under Knowledge.</div>}
          {collections.map((c) => (
            <label key={c.collection_id} style={{ opacity: useKnowledge ? 1 : .5 }}>
              <input type="checkbox" disabled={!useKnowledge} checked={ids.includes(c.collection_id)}
                onChange={(e) => {
                  const next = e.target.checked ? [...ids, c.collection_id] : ids.filter((x) => x !== c.collection_id);
                  setSelected(next.length === collections.length ? null : next);
                }} />
              <span style={{ flex: 1 }}>{c.name}</span>
              <span className={`badge ${c.scope === "global" ? "accent" : ""}`}>{c.scope === "global" ? "Shared" : "Mine"}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function FeedbackDialog({ turn, onClose }: { turn: Turn; onClose: () => void }) {
  const toast = useToast();
  const [correct, setCorrect] = useState("");
  const [comment, setComment] = useState("");
  const [reviewType, setReviewType] = useState("accuracy");
  const [origRating, setOrigRating] = useState<number | null>(null);
  const [corrRating, setCorrRating] = useState<number | null>(null);
  const REVIEW_TYPES = ["accuracy", "completeness", "clarity", "tone", "factuality", "safety", "style", "grounding", "other"];
  const rateRow = (label: string, val: number | null, set: (n: number | null) => void) => (
    <Field label={label}>
      <div className="row" role="radiogroup">
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" className="btn ghost sm"
            aria-pressed={val === n} onClick={() => set(val === n ? null : n)}
            style={val === n ? { color: n <= 2 ? "var(--danger)" : n === 3 ? "#d9a514" : "var(--ok)", borderColor: "currentColor" } : undefined}>{n}</button>
        ))}
      </div>
    </Field>
  );
  const m = useMutation({
    mutationFn: () => api("/api/feedback", { body: { feedback_type: "correction", question: turn.question, original_answer: turn.answer, correct_answer: correct, user_comment: comment, review_type: reviewType, original_rating: origRating, corrected_rating: corrRating } }),
    onSuccess: () => { toast("Correction sent. An administrator will review it."); onClose(); },
  });
  return (
    <Dialog title="Suggest a correction" onClose={onClose}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Trusted corrections become a shared knowledge source, so the next person asking gets the right answer.</p>
        <ErrorBox error={m.error} />
        <Field label="What should the answer say?"><textarea className="textarea" value={correct} onChange={(e) => setCorrect(e.target.value)} rows={6} /></Field>
        <Field label="Review type">
          <select className="input" value={reviewType} onChange={(e) => setReviewType(e.target.value)}>
            {REVIEW_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        {rateRow("Rate the original answer", origRating, setOrigRating)}
        {rateRow("Rate your corrected answer", corrRating, setCorrRating)}
        <Field label="Comment" hint="Optional"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!correct.trim() || m.isPending} onClick={() => m.mutate()}>Send correction</button>
        </div>
      </div>
    </Dialog>
  );
}

/** Extract v4/OWIS web-source payloads attached to a completed turn, if any.
 *  Backend fields are forward-compatible: `web_sources`, `related_sources`,
 *  `v4.sources`, or `sydney.web_sources` on the done event / persisted data. */
function webSourcesForTurn(turn: Turn): {
  sources: RelatedSource[];
  searchedAt?: string;
  partial?: boolean;
  providers?: string[];
  error?: string | null;
} | null {
  if (turn.streaming || !turn.answer) return null;
  const done = (turn.done ?? {}) as Record<string, unknown>;
  const sydney = (done.sydney ?? {}) as Record<string, unknown>;
  const v4 = (done.v4 ?? sydney.v4 ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    done.web_sources, done.related_sources, done.sources_web,
    v4.sources, v4.results, v4.related_sources,
    sydney.web_sources, sydney.related_sources,
  ];
  const raw = candidates.find((c) => Array.isArray(c) && (c as unknown[]).length > 0);
  const errRaw = done.web_search_error ?? v4.error ?? sydney.web_search_error;
  const sources = normalizeRelatedSources(raw);
  if (!sources.length && typeof errRaw !== "string") return null;
  return {
    sources,
    searchedAt: (done.web_searched_at ?? v4.searched_at ?? v4.searchedAt ?? sydney.web_searched_at) as string | undefined,
    partial: (done.web_search_partial ?? v4.partial ?? sydney.web_search_partial) as boolean | undefined,
    providers: Array.isArray(done.web_search_providers) ? (done.web_search_providers as string[])
      : Array.isArray(v4.providers) ? (v4.providers as string[]) : undefined,
    error: typeof errRaw === "string" ? errRaw : null,
  };
}

function TurnView({ turn, onFollow, onCite, highlight, onQuote, onRegen, onEdit, onBranch, onRetry, branchBusy }: { turn: Turn; onFollow: (q: string) => void; onCite: (t: Turn, id: string) => void; highlight: string | null; onQuote: (t: string) => void; onRegen: () => void; onEdit: (q: string) => void; onBranch: () => void; onRetry?: () => void; branchBusy?: boolean }) {
  const toast = useToast();
  const [rated, setRated] = useState<number | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const copyText = async (txt: string, md = false) => {
    try { await navigator.clipboard.writeText(txt); }
    catch {
      const ta = document.createElement("textarea"); ta.value = txt;
      ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* ignore */ }
      ta.remove();
    }
    if (!md) { setCopied(true); setTimeout(() => setCopied(false), 1500); }
    else toast("Markdown copied", "info");
  };
  const toKb = async () => {
    try {
      const cols = await api<Collection[]>("/api/knowledge/collections");
      // Prefer the user's own collection; shared ones need admin rights to write.
      const target = cols.find((c) => c.scope === "personal") ?? cols[0];
      if (!target) { toast("No knowledge collection available", "error"); return; }
      const md = `# ${turn.question}\n\n${turn.answer}\n`;
      await upload(`/api/knowledge/collections/${target.collection_id}/documents`, new File([md], `answer-${Date.now()}.md`, { type: "text/markdown" }));
      toast(`Saved to "${target.name}"`, "info");
    } catch (e) { toast(e instanceof Error ? e.message : "KB save failed", "error"); }
  };
  const rate = (rating: number) => {
    setRated(rating);
    api("/api/feedback", { body: { feedback_type: "rating", question: turn.question, original_answer: turn.answer, original_rating: rating } })
      .catch((e) => { setRated(null); toast(e.message, "error"); });
  };
  const t = turn.done?.timings;
  return (
    <>
      <UserBubble text={turn.question} />
      <div className="msg-assistant">
        {turn.streaming && !turn.answer && <div className="status-line"><span className="pulse" />{turn.phase ?? "Thinking"}…</div>}
        {turn.answer && <div>{<V5AwareAnswer text={turn.answer} onCite={(id) => onCite(turn, id)}
          citationIds={new Set(turn.sources.map((s) => s.cite_id))}
          fallback={<Answer text={turn.answer} onCite={(id) => onCite(turn, id)} />} />}{turn.streaming && <span className="caret" />}</div>}
        {turn.error && (
          <div className="alert error" role="alert">
            {turn.error}
            {onRetry && !turn.streaming && <button type="button" className="btn ghost sm" style={{ marginLeft: "var(--space-2)" }} onClick={onRetry}><RefreshCw size={13} />Retry</button>}
          </div>
        )}
        {!turn.streaming && turn.answer && (
          <div className="xs muted">{turn.sources.length ? `Grounded in ${turn.sources.length} source${turn.sources.length > 1 ? "s" : ""}` : "No sources used"}</div>
        )}
        {turn.sources.length > 0 && (
          <div className="sources" aria-label="Sources">
            {turn.sources.map((s) => (
              <button key={s.cite_id} className={`source${highlight === `${turn.key}:${s.cite_id}` ? " hl" : ""}`} onClick={() => onCite(turn, s.cite_id)}>
                <b><em className="source-n">{s.cite_id.slice(1)}</em>{s.document_name ?? "Record"}{s.page ? ` · p.${s.page}` : ""}</b>
                <span>{s.question || s.heading || s.text}</span>
              </button>
            ))}
          </div>
        )}
        {!turn.streaming && turn.done?.sydney && (
          <SydneyChatExtras sydney={turn.done.sydney} onSourceClick={(src) => {
            // Sydney sources carry record ids; open the matching cited source
            // in the evidence pane when it is among this turn's sources.
            const docId = typeof src.metadata?.document_id === "string" ? src.metadata.document_id : undefined;
            const match = turn.sources.find((s) => s.record_id === src.id || (docId && s.document_id === docId && (src.page == null || s.page === src.page)));
            if (match) onCite(turn, match.cite_id);
          }} />
        )}
        {!turn.streaming && (() => {
          const web = webSourcesForTurn(turn);
          return web ? (
            <RelatedSourcesDrawer
              sources={web.sources}
              searchedAt={web.searchedAt}
              partial={web.partial}
              providers={web.providers}
              error={web.error}
            />
          ) : null;
        })()}
        {!turn.streaming && turn.answer && (
          <div className="msg-meta">
            <button className="btn ghost sm" onClick={() => { navigator.clipboard?.writeText(turn.answer); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>{copied ? <Check size={14} /> : <Copy size={14} />}Copy</button>
            <button className="btn ghost sm" onClick={() => onEdit(turn.question)} title="Edit question"><Pencil size={14} />Edit</button>
            <span className="rate-group" role="radiogroup" aria-label="Rate answer">
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" className="btn ghost sm rate-btn"
                  aria-pressed={rated === n} onClick={() => rate(n)}
                  style={rated === n ? { color: n <= 2 ? "var(--danger)" : n === 3 ? "var(--warn, #d9a514)" : "var(--ok)" } : undefined}>{n}</button>
              ))}
            </span>
            <button className="btn ghost sm" onClick={() => setCorrecting(true)}><PenLine size={14} />Correct</button>
            <button className="btn ghost sm" onClick={() => onRegen()}><RefreshCw size={14} />Regenerate</button>
            <button className="btn ghost sm" onClick={() => copyText(`**Answer:**\n\n${turn.answer}`, true)}>Copy MD</button>
            <button className="btn ghost sm" onClick={() => onQuote(`> ${turn.answer.replace(/\n/g, "\n> ")}`)}>Quote</button>
            <button className="btn ghost sm" onClick={toKb}>→ KB</button>
            <button className="btn ghost sm" onClick={onBranch} disabled={branchBusy} title="Start a new chat from this answer">{branchBusy ? "Branching…" : "Branch"}</button>
            <SpeechControls text={turn.answer} />
            {turn.answer && devStatsOn() && <button className="btn ghost sm" onClick={() => setStatsOpen(!statsOpen)} aria-expanded={statsOpen}>Stats</button>}
            {t && <span className="tnum">· {(t.total_ms / 1000).toFixed(1)}s</span>}
            {turn.done?.model && <span>· {turn.done.model}</span>}
            {turn.done?.word_count ? <span>· {turn.done.word_count} words</span> : null}
            {turn.sources.length > 0 && <span>· rag · {turn.sources.length} records</span>}
            {t?.generation_ms ? <span className="tnum">· {(t.generation_ms / 1000).toFixed(1)}s gen</span> : null}
            {turn.done?.cancelled && <span className="badge warn">Stopped</span>}
          </div>
        )}
        {statsOpen && turn.answer && <StatsDrawer t={turn.done?.telemetry ?? fallbackTelemetry(turn)} />}
        {!turn.streaming && turn.answer && (() => {
          const ups = cleanFollowUps(turn.done?.follow_ups?.length ? turn.done.follow_ups : fallbackFollowUps(turn.question));
          return ups.length ? (
            <div className="followups">{ups.map((f) => <button key={f} className="followup" onClick={() => onFollow(f)}>{f}</button>)}</div>
          ) : null;
        })()}
      </div>
      {correcting && <FeedbackDialog turn={turn} onClose={() => setCorrecting(false)} />}
    </>
  );
}


function fallbackTelemetry(turn: Turn): NonNullable<DoneEvent["telemetry"]> {
  const d = turn.done;
  const words = (turn.answer.match(/\w+/g) ?? []);
  const grams = words.length >= 6 ? [...Array(words.length - 2)].map((_, i) => words.slice(i, i + 3).join(" ")) : [];
  const uniq = grams.length ? Math.round((new Set(grams).size / grams.length) * 100) : null;
  const genS = d?.timings?.generation_ms ? d.timings.generation_ms / 1000 : null;
  const outTok = turn.answer.length ? Math.round(turn.answer.length / 4) : null;
  return {
    engine: null, model: d?.model ?? null,
    stop_reason: d?.cancelled ? "aborted" : "eos",
    ttft_ms: null,
    stage_ms: d?.timings ? { retrieval: d.timings.retrieval_ms, generation: d.timings.generation_ms, eval: null, total: d.timings.total_ms } : undefined,
    est_prompt_tokens: null, est_output_tokens: outTok,
    ctx_used: null, ctx_length: null, ctx_pct: null,
    tok_s: outTok && genS ? Math.round(outTok / genS * 10) / 10 : null,
    uniq_ratio: uniq != null ? uniq / 100 : null,
    top_sim: turn.sources.length ? Math.max(...turn.sources.map((x) => x.relevance ?? 0)) || null : null,
    grounded: turn.sources.length ? `${turn.sources.length}/${turn.sources.length}` : "n/a",
    retrieval: turn.sources.length ? "rag" : "off",
    records: turn.sources.length,
    word_count: d?.word_count ?? words.length,
    conf: null, ppl: null, sentiment: null, revisions: 0, peak_mem_mb: null,
  } as unknown as NonNullable<DoneEvent["telemetry"]>;
}

function fallbackFollowUps(q: string): string[] {
  const topic = q.trim().replace(/[?!.]+$/, "").slice(0, 80) || "this topic";
  return [
    `Can you explain the key points about ${topic}?`,
    `What are the limitations or counterarguments to ${topic}?`,
    `Can you give a concrete example related to ${topic}?`,
    `How does ${topic} connect to current events or practical applications?`,
  ];
}

function fmtT(v?: number | null, unit = "", digits = 1) { return v == null ? "n/a" : `${typeof v === "number" ? v.toFixed(digits) : v}${unit}`; }

function StatsDrawer({ t }: { t: NonNullable<DoneEvent["telemetry"]> }) {
  const eng = [t.engine, t.model].filter(Boolean).join(" | ") || "n/a";
  const ctx = t.ctx_used != null ? `${t.ctx_used} / ${t.ctx_length ?? "?"}${t.ctx_pct != null ? ` (${t.ctx_pct}%)` : ""}` : "n/a";
  const stage = t.stage_ms ? `ret ${t.stage_ms.retrieval ?? 0}ms · gen ${t.stage_ms.generation ?? 0}ms${t.stage_ms.eval != null ? ` · eval ${t.stage_ms.eval}ms` : ""}` : "n/a";
  const rows: [string, string][] = [
    ["engine", eng],
    ["stop", t.stop_reason ?? "n/a"],
    ["TTFT", fmtT(t.ttft_ms != null ? t.ttft_ms / 1000 : null, "s", 2)],
    ["elapsed", `${fmtT(t.stage_ms?.total != null ? t.stage_ms.total / 1000 : null, "s")}  ·  tok/s: ${fmtT(t.tok_s)}`],
    ["tokens", `${t.est_output_tokens ?? "?"}${t.est_output_tokens != null ? "" : ""} out · prompt ~${t.est_prompt_tokens ?? "?"} est`],
    ["ctx", ctx],
    ["conf", `${t.conf != null ? `${Math.round(t.conf * 100)}%` : "n/a"}  ·  ppl: ${fmtT(t.ppl, "", 2)}`],
    ["uniq", `${t.uniq_ratio != null ? `${Math.round(t.uniq_ratio * 100)}%` : "n/a"}  ·  top_sim: ${fmtT(t.top_sim, "", 3)}`],
    ["stage", stage],
    ["grounded", `${t.grounded ?? "n/a"}  ·  ${t.retrieval ?? "off"} · ${t.records ?? 0} records`],
    ["flags", `${t.sentiment ?? "—"} · rev ${t.revisions ?? 0}`],
    ["RAM", t.peak_mem_mb != null ? `${(t.peak_mem_mb / 1024).toFixed(1)} GB` : "n/a"],
    ["words", `${t.word_count ?? "?"} · out cap: auto`],
  ];
  return (
    <div className="stats-drawer">
      {rows.map(([k, v]) => <div key={k} className="stats-row"><span className="stats-k">{k}</span><span className="stats-v mono">{v}</span></div>)}
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="msg-user-wrap">
      <div className="msg-user">{text}</div>
    </div>
  );
}

// The backend `follow_ups` list can contain raw retrieved-chunk fragments
// (backend/rama_server/rag/pipeline.py::_retrieval_follow_ups seeds
// suggestions from record question/heading/text). Keep only clean,
// standalone questions so chips never render document excerpts.
export function cleanFollowUps(ups: string[] | null | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ups ?? []) {
    if (typeof raw !== "string") continue;
    if (/[\r\n]/.test(raw)) continue; // chunk text, not a single-line question
    let s = raw.replace(/\s+/g, " ").trim();
    // strip leading list markers like "- ", "* ", "1. "
    s = s.replace(/^([-*•]|\d{1,2}[.)])\s+/, "").trim();
    if (!s.endsWith("?") || s.length > 160) continue;
    // markdown / chunk artifacts: emphasis, code, math, links, rules
    if (/[`*_$~#|[\]{}<>\\]/.test(s)) continue;
    if (s.includes("---") || s.includes("...") || s.includes("…")) continue;
    // multi-sentence fragments ("… end. Another?" ) are chunk text, not questions
    if (/\.\s/.test(s.slice(0, -1))) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= 4) break;
  }
  return out;
}

const TOPICS = [...new Set(QUESTIONS.map(([t]) => t))];

// Fisher-Yates driven by a small seeded PRNG (mulberry32), so a seed gives a stable order.
export function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function Welcome({ onPick }: { onPick: (q: string) => void }) {
  const [topic, setTopic] = useState("All");
  const [seed, setSeed] = useState(0);
  const cards = useMemo(() => {
    const pool = QUESTIONS.filter(([t]) => topic === "All" || t === topic);
    return seededShuffle(pool, seed + 1).slice(0, 24);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, seed]);
  return (
    <div className="welcome">
      <h1 className="welcome-h">How can I help you today?</h1>
      <p className="welcome-sub">Chat with your knowledge base — or ask anything below.</p>
      <div className="welcome-chips">
        {["All", ...TOPICS].map((t) => (
          <button key={t} className={`chip${topic === t ? " active" : ""}`} onClick={() => { setTopic(t); setSeed((n) => n + 1); }}>{t}</button>
        ))}
      </div>
      <div className="welcome-grid">
        {cards.map(([t, q]) => (
          <button key={q} className="qcard" onClick={() => onPick(q)}>
            <span className="qcard-topic">{t}</span>
            <span className="qcard-q">{q}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function ChatPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [selected, setSelected] = useState<string[] | null>(null);
  const [useKnowledge, setUseKnowledge] = useState(true);
  const [convOpen, setConvOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [cite, setCite] = useState<{ turn: Turn; source: Source } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [convLoading, setConvLoading] = useState(false);
  const [convError, setConvError] = useState<string | null>(null);
  const [convRetry, setConvRetry] = useState(0);
  const [branching, setBranching] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const skipLoadRef = useRef<string | null>(null);
  const streaming = turns.some((t) => t.streaming);
  // B2: server-side chat -> project lookup
  const chatProjectQ = useQuery({
    queryKey: ["chat-project", conversationId], enabled: !!conversationId,
    queryFn: () => sydneyApi.chatProject(conversationId!).catch(() => null), staleTime: 30000,
  });
  const chatProject = chatProjectQ.data ?? undefined;
  // B1: server-side project -> collection references (replaces localStorage)
  const projectRefsQ = useQuery({
    queryKey: ["project-refs", chatProject?.project_id], enabled: !!chatProject,
    queryFn: () => sydneyApi.getProjectCollections(chatProject!.project_id).catch(() => null), staleTime: 30000,
  });
  const projectRefs = projectRefsQ.data?.collection_ids ?? [];

  const convs = useQuery({ queryKey: ["conversations"], queryFn: () => api<ConversationEntry[]>("/api/conversations") });
  const collections = useQuery({ queryKey: ["collections"], queryFn: () => api<Collection[]>("/api/knowledge/collections") });
  // Persistent scope indicator: which model is answering, shared with the Models page cache.
  const modelStatus = useQuery({
    queryKey: ["model-status"], staleTime: 15000,
    queryFn: () => api<{ backend?: string; model?: string; loaded?: boolean }>("/api/models/status"),
  });
  const search = useQuery({
    queryKey: ["conv-search", filter], enabled: filter.trim().length > 1,
    queryFn: () => api<ConversationEntry[]>(`/api/conversations/search?q=${encodeURIComponent(filter)}`),
  });

  useEffect(() => {
    setConvOpen(false);
    if (!conversationId) { setTurns([]); setConvError(null); setConvLoading(false); return; }
    if (skipLoadRef.current === conversationId) { skipLoadRef.current = null; setConvError(null); setConvLoading(false); return; }
    let alive = true;
    setConvLoading(true);
    setConvError(null);
    api<{ messages: Message[] }>(`/api/conversations/${conversationId}`)
      .then((c) => { if (alive) { setTurns(turnsFromMessages(c.messages)); setConvError(null); } })
      .catch((e) => {
        if (!alive) return;
        // A missing conversation still routes home; anything else gets a retryable error.
        if (e instanceof ApiError && e.status === 404) { toast(e.message, "error"); navigate("/chat", { replace: true }); return; }
        setConvError(e instanceof Error ? e.message : "This conversation could not be loaded.");
      })
      .finally(() => { if (alive) setConvLoading(false); });
    return () => { alive = false; };
  }, [conversationId, convRetry]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = threadRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 240) el.scrollTop = el.scrollHeight;
  }, [turns]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function send(question: string) {
    const q = question.trim();
    if (!q || streaming) return;
    setInput("");
    const key = `t${Date.now()}`;
    const update = (fn: (t: Turn) => Turn) => setTurns((ts) => ts.map((t) => (t.key === key ? fn(t) : t)));
    setTurns((ts) => [...ts, { key, question: q, answer: "", sources: [], streaming: true, phase: "Planning" }]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    // B1: project chats send project_id; the server resolves referenced
    // collections itself and ignores client-sent collection_ids.
    const scopeIds = projectRefs.length ? projectRefs : selected;
    const body = { question: q, conversation_id: conversationId ?? null, project_id: chatProject?.project_id ?? null, depth: "auto", use_knowledge: useKnowledge, collection_ids: useKnowledge && !chatProject ? scopeIds : [] };
    try {
      await streamChat(body, (e: StreamEvent) => {
        switch (e.type) {
          case "start": requestIdRef.current = e.request_id; break;
          case "plan": update((t) => ({ ...t, phase: useKnowledge ? "Searching your knowledge" : "Writing" })); break;
          case "sources": update((t) => ({ ...t, sources: e.records, phase: e.records.length ? `Reading ${e.records.length} source${e.records.length > 1 ? "s" : ""}` : "Writing" })); break;
          case "token": update((t) => ({ ...t, answer: t.answer + e.text })); break;
          case "error": update((t) => ({ ...t, error: e.error })); break;
          case "done": update((t) => ({ ...t, done: e, answer: e.answer || t.answer, messageId: (e as { message_id?: string }).message_id, streaming: false })); break;
          case "saved":
            if (e.conversation_id && e.conversation_id !== conversationId) {
              skipLoadRef.current = e.conversation_id;
              navigate(`/chat/${e.conversation_id}`, { replace: !conversationId });
            }
            qc.invalidateQueries({ queryKey: ["conversations"] });
            break;
        }
      }, ctrl.signal);
    } catch (err) {
      if ((err as Error).name !== "AbortError") update((t) => ({ ...t, error: (err as Error).message }));
    } finally {
      update((t) => ({ ...t, streaming: false }));
      abortRef.current = null;
    }
  }

  function stop() {
    const id = requestIdRef.current;
    if (id) api(`/api/chat/${id}/cancel`, { method: "POST" }).catch(() => {});
    setTimeout(() => abortRef.current?.abort(), 400);
  }

  async function branchFrom(turn: Turn) {
    if (!conversationId || branching) return;
    setBranching(turn.key);
    try {
      // B3: the done event carries the assistant message_id — no text matching.
      let hitId = turn.messageId;
      if (!hitId) {
        const tree = await api<{ messages: { id: string; role: string; text: string }[] }>(`/api/conversations/${conversationId}?tree=1`);
        hitId = tree.messages.filter((m) => m.role === "assistant").find((m) => m.text === turn.answer)?.id;
      }
      if (!hitId) { toast("Could not find this answer on the server to branch from", "error"); return; }
      const r = await sydneyApi.forkChat(conversationId, hitId);
      qc.invalidateQueries({ queryKey: ["conversations"] });
      toast("Branched into a new chat");
      navigate(`/chat/${r.conversation_id}`);
    } catch (e) { toast((e as Error).message, "error"); }
    finally { setBranching(null); }
  }

  async function exportCurrent(format: ExportFormat) {
    if (!conversationId || exporting) return;
    setExporting(format);
    try {
      const r = await sydneyApi.exportChat(conversationId, format) as Record<string, unknown>;
      const name = (r.name ?? r.filename ?? r.file) as string | undefined;
      if (!name) { toast("Export started", "info"); return; }
      const blob = await sydneyApi.downloadExport(name);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement("a"), { href: url, download: name });
      a.click(); URL.revokeObjectURL(url);
      toast(`Exported as ${format.toUpperCase()}`, "info");
    } catch (e) { toast((e as Error).message, "error"); }
    finally { setExporting(null); }
  }

  async function remove(id: string) {
    try {
      await api(`/api/conversations/${id}`, { method: "DELETE" });
      qc.invalidateQueries({ queryKey: ["conversations"] });
      if (id === conversationId) navigate("/chat");
    } catch (e) { toast((e as Error).message, "error"); }
  }

  const list = filter.trim().length > 1 ? search.data ?? [] : [...(convs.data ?? [])].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

  return (
    <div className={`chat${cite ? " with-evidence" : ""}`}>
      <aside className={`convs${convOpen ? " open" : ""}`} aria-label="Conversations">
        <div className="convs-head">
          <button className="btn primary" onClick={() => navigate("/chat")}><Plus size={16} />New chat</button>
          <div style={{ position: "relative" }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 13, color: "var(--text-faint)" }} />
            <input className="input" placeholder="Search conversations" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ paddingLeft: 30 }} aria-label="Search conversations" />
          </div>
        </div>
        <div className="convs-list">
          {convs.isLoading && <div className="xs muted" style={{ padding: "var(--space-3)" }}>Loading…</div>}
          {!convs.isLoading && list.length === 0 && <div className="xs muted" style={{ padding: "var(--space-3)" }}>{filter ? "No matches." : "Your conversations will appear here."}</div>}
          {list.map((c) => (
            <div key={c.id} className={`conv${c.id === conversationId ? " active" : ""}`} role="button" tabIndex={0}
              onClick={() => navigate(`/chat/${c.id}`)} onKeyDown={(e) => e.key === "Enter" && navigate(`/chat/${c.id}`)}>
              <span className="t">{c.title || "Untitled"}</span>
              <span className="xs faint">{c.updatedAt ? relTime(c.updatedAt) : ""}</span>
              <button className="btn ghost icon sm del" aria-label={`Delete ${c.title}`} onClick={(e) => { e.stopPropagation(); remove(c.id); }}><Trash2 size={13} /></button>
            </div>
          ))}
        </div>
      </aside>
      {convOpen && <div className="scrim open" style={{ zIndex: 35 }} onClick={() => setConvOpen(false)} />}

      <section className="thread-col">
        <div ref={threadRef} className="thread">
          <div className="thread-inner">
            {convLoading && turns.length === 0 ? (
              <div className="stack" role="status" aria-label="Loading conversation" style={{ maxWidth: 640, margin: "0 auto", width: "100%" }}>
                <SkeletonRows n={4} />
              </div>
            ) : convError ? (
              <div className="alert error" role="alert" style={{ maxWidth: 640, margin: "0 auto" }}>
                {convError}
                <div style={{ marginTop: "var(--space-2)" }}>
                  <button type="button" className="btn ghost sm" onClick={() => setConvRetry((n) => n + 1)}><RefreshCw size={13} />Retry</button>
                  <button type="button" className="btn ghost sm" onClick={() => navigate("/chat")}>New chat</button>
                </div>
              </div>
            ) : turns.length === 0 ? (
              <Welcome onPick={send} />
            ) : turns.map((t, i) => (
              <TurnView key={t.key} turn={t} onFollow={send} highlight={highlight} onQuote={(txt) => setInput((v) => (v ? v + "\n\n" : "") + txt + "\n")} onRegen={() => { const q = t.question; setTurns((ts) => ts.slice(0, i)); send(q); }} onEdit={setInput} onBranch={() => branchFrom(t)} branchBusy={branching === t.key}
                onRetry={() => { const q = t.question; setTurns((ts) => ts.filter((x) => x.key !== t.key)); send(q); }}
                onCite={(turn, id) => {
                  const source = turn.sources.find((s) => s.cite_id === id);
                  setHighlight(`${turn.key}:${id}`);
                  if (source) setCite({ turn, source });
                }} />
            ))}
          </div>
        </div>
        <div className="composer-wrap">
          <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
            <label htmlFor="q" className="sr-only">Message</label>
            <textarea id="q" ref={textRef} rows={1} value={input} placeholder="Ask a question…"
              onChange={(e) => { setInput(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(e.target.scrollHeight, 240)}px`; }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(input); } }} />
            <div className="composer-bar">
              <button type="button" className="btn ghost icon sm conv-toggle" aria-label="Show conversations" onClick={() => setConvOpen(true)}><PanelLeft size={15} /></button>
              <CollectionPicker collections={collections.data ?? []} selected={selected} setSelected={setSelected} useKnowledge={useKnowledge} setUseKnowledge={setUseKnowledge}
                loading={collections.isLoading} error={collections.isError ? collections.error : null} onRetry={() => collections.refetch()} />
              {chatProject && <span className="badge accent" title={`Retrieval scope for this chat${chatProject.title ? `: ${chatProject.title}` : ""}`}>{chatProject.title} · {projectRefs.length ? `${projectRefs.length} collection${projectRefs.length === 1 ? "" : "s"}` : "all collections"}</span>}
              {modelStatus.data?.model ? (
                <span className="badge truncate" style={{ maxWidth: "9rem" }} title={`Answering model: ${modelStatus.data.model}${modelStatus.data.backend ? ` (${modelStatus.data.backend})` : ""}`}>
                  {modelStatus.data.model}
                </span>
              ) : null}
              {conversationId && (["md", "pdf", "docx"] as ExportFormat[]).map((f) => (
                <button key={f} type="button" className="btn ghost sm" disabled={exporting != null} onClick={() => exportCurrent(f)} title={`Export this chat as ${f.toUpperCase()}`}>{exporting === f ? "Exporting…" : f.toUpperCase()}</button>
              ))}
              <SpeechControls text="" onDictation={(txt) => setInput((v) => (v ? `${v} ${txt}` : txt))} />
              <span className="grow" />
              {streaming
                ? <button type="button" className="btn icon" onClick={stop} aria-label="Stop generating"><Square size={14} fill="currentColor" /></button>
                : <button type="submit" className="btn primary icon" disabled={!input.trim()} aria-label="Send"><ArrowUp size={18} /></button>}
            </div>
          </form>
        </div>
      </section>

      {cite && (() => {
        const list = cite.turn.sources;
        const idx = list.findIndex((x) => x.cite_id === cite.source.cite_id);
        const go = (d: number) => { const n = list[idx + d]; if (n) { setHighlight(`${cite.turn.key}:${n.cite_id}`); setCite({ turn: cite.turn, source: n }); } };
        return (
          <aside className="evidence" aria-label="Evidence">
            <div className="row between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
              <div style={{ minWidth: 0 }}>
                <div className="xs muted">Source {cite.source.cite_id.slice(1)} of {list.length}</div>
                <b style={{ overflowWrap: "anywhere" }}>{cite.source.document_name ?? "Record"}</b>
              </div>
              <button className="btn ghost icon sm" aria-label="Close evidence" onClick={() => setCite(null)}><X size={16} /></button>
            </div>
            <div className="row">
              {cite.source.page != null && <span className="badge">Page {cite.source.page}</span>}
              {cite.source.heading && <span className="badge">{cite.source.heading}</span>}
              {cite.source.relevance != null && <span className="badge accent">Relevance {Math.round(cite.source.relevance * 100)}%</span>}
            </div>
            {cite.source.question && <p style={{ margin: 0, fontWeight: 600 }}>{cite.source.question}</p>}
            <p className="answer" style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: "var(--text-base)" }}>{stripQA(cite.source.text, cite.source.question)}</p>
            <div className="row between">
              <button className="btn ghost sm" disabled={idx <= 0} onClick={() => go(-1)}><ChevronLeft size={14} />Previous</button>
              <button className="btn ghost sm" disabled={idx >= list.length - 1} onClick={() => go(1)}>Next<ChevronRight size={14} /></button>
            </div>
          </aside>
        );
      })()}
    </div>
  );
}
