import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  GitCompareArrows,
  History,
  ListChecks,
  RefreshCw,
  Scale,
} from "lucide-react";
import {
  sydneyApi,
  type IntelAspect,
  type IntelContradiction,
  type IntelEvent,
  type ProjectDocument,
  type SydneyCompareResult,
} from "../../lib/sydneyApi";
import { Empty, ErrorBox, Field, SkeletonRows } from "../../ui";
import { useSydneyFlags } from "../../hooks/useSydneyFlags";
import {
  DocPicker,
  docName,
  idsPayload,
  skippedNote,
  useProjectDocuments,
} from "./intelShared";

type NameOf = (id?: string | null) => string;

function useDocSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return { selected, toggle, payload: idsPayload(selected) };
}

function IntelCard({
  icon,
  title,
  desc,
  children,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  children: ReactNode;
}) {
  return (
    <section className="card stack" style={{ gap: "var(--space-3)" }}>
      <div>
        <h2 className="card-title" style={{ marginBottom: "var(--space-1)" }}>
          {icon}
          {title}
        </h2>
        <p className="xs muted" style={{ margin: 0 }}>
          {desc}
        </p>
      </div>
      {children}
    </section>
  );
}

function ResultArea({
  pending,
  error,
  onRetry,
  children,
}: {
  pending: boolean;
  error: unknown;
  onRetry: () => void;
  children: ReactNode;
}) {
  if (pending) return <SkeletonRows n={3} />;
  if (error) {
    return (
      <div className="stack" style={{ maxWidth: 640 }}>
        <ErrorBox error={error} />
        <div>
          <button className="btn sm" onClick={onRetry}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

function severityBadge(severity?: string) {
  const s = (severity ?? "").toLowerCase();
  return `badge${s === "review" ? " warn" : ""}`;
}

function excerpt(text?: string, max = 160): string {
  if (!text) return "—";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// ---------------------------------------------------------------- compare --

function compareColumns(
  res: SydneyCompareResult | undefined,
  nameOf: NameOf,
): { id: string; label: string }[] {
  const cols: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const s of res?.sources ?? []) {
    if (s.document_id && !seen.has(s.document_id)) {
      seen.add(s.document_id);
      cols.push({ id: s.document_id, label: s.filename || nameOf(s.document_id) });
    }
  }
  for (const a of res?.aspects ?? []) {
    for (const id of Object.keys(a.per_doc ?? {})) {
      if (!seen.has(id)) {
        seen.add(id);
        cols.push({ id, label: nameOf(id) });
      }
    }
  }
  return cols;
}

function AspectCard({
  aspect,
  cols,
}: {
  aspect: IntelAspect;
  cols: { id: string; label: string }[];
}) {
  const perDoc = aspect.per_doc ?? {};
  const rows =
    cols.length > 0
      ? cols
      : Object.keys(perDoc).map((id) => ({ id, label: id }));
  return (
    <div className="card stack" style={{ padding: "var(--space-4)" }}>
      <h3 className="card-title">{aspect.name}</h3>
      {aspect.verdict ? (
        <p className="small" style={{ margin: 0 }}>
          <b>Verdict:</b> {aspect.verdict}
        </p>
      ) : null}
      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Document</th>
                <th>What it says</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <td className="small" style={{ whiteSpace: "nowrap" }}>
                    {c.label}
                  </td>
                  <td className="small">
                    {perDoc[c.id] || <span className="faint">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CompareCard({
  projectId,
  docs,
  docsError,
  nameOf,
  canCompare,
}: {
  projectId: string;
  docs: ProjectDocument[];
  docsError?: unknown;
  nameOf: NameOf;
  canCompare: boolean;
}) {
  const { selected, toggle, payload } = useDocSelection();
  const [aspect, setAspect] = useState("");
  const run = useMutation({
    mutationFn: () =>
      sydneyApi.compareDocuments(projectId, {
        ...payload,
        ...(aspect.trim() ? { aspect: aspect.trim() } : {}),
      }),
  });
  const res = run.data;
  const cols = compareColumns(res, nameOf);
  const skipped = skippedNote(res?.skipped);

  return (
    <IntelCard
      icon={<GitCompareArrows size={16} />}
      title="Compare documents"
      desc="Ask the model to compare project documents on shared aspects. Needs at least two parsed documents; uses the summaries model."
    >
      <DocPicker
        docs={docs}
        selected={selected}
        disabled={run.isPending}
        error={docsError}
        onToggle={(id) => {
          toggle(id);
          run.reset();
        }}
      />
      <Field
        label="Aspect (optional)"
        hint="e.g. methodology, conclusions, risks — leave blank to let the model choose"
      >
        <input
          className="input"
          maxLength={300}
          value={aspect}
          disabled={run.isPending}
          placeholder="Focus the comparison…"
          onChange={(e) => {
            setAspect(e.target.value);
            run.reset();
          }}
        />
      </Field>
      <div className="row">
        <button
          type="button"
          className="btn primary sm"
          disabled={run.isPending || !canCompare}
          onClick={() => run.mutate()}
        >
          {run.isPending ? "Comparing…" : "Run compare"}
        </button>
        {run.isPending && (
          <span className="xs muted">
            Analysing documents — this can take a while…
          </span>
        )}
      </div>
      {!canCompare && (
        <p className="xs muted" style={{ margin: 0 }}>
          Document comparison needs the summaries feature
          (sydney_summaries_v1), which is off for this workspace.
        </p>
      )}
      <ResultArea
        pending={run.isPending}
        error={run.error}
        onRetry={() => run.mutate()}
      >
        {res && (
          <div className="stack" style={{ gap: "var(--space-3)" }}>
            <p className="xs muted" style={{ margin: 0 }}>
              {res.documents != null && (
                <>
                  Compared {res.documents} document
                  {res.documents === 1 ? "" : "s"}.{" "}
                </>
              )}
              {skipped}
            </p>
            {(res.aspects ?? []).length ? (
              (res.aspects ?? []).map((a, i) => (
                <AspectCard key={i} aspect={a} cols={cols} />
              ))
            ) : res.raw_analysis ? (
              <div
                className="card"
                style={{ padding: "var(--space-3) var(--space-4)" }}
              >
                <p className="xs muted" style={{ margin: "0 0 var(--space-2)" }}>
                  The analysis could not be parsed into aspects — raw output
                  below.
                </p>
                <pre
                  className="small mono"
                  style={{
                    whiteSpace: "pre-wrap",
                    margin: 0,
                    overflowWrap: "anywhere",
                  }}
                >
                  {res.raw_analysis}
                </pre>
              </div>
            ) : (
              <Empty title="No comparison produced">
                The model returned no usable aspects for these documents.
              </Empty>
            )}
            {res.disclaimer && (
              <p className="xs faint" style={{ margin: 0 }}>
                {res.disclaimer}
              </p>
            )}
          </div>
        )}
      </ResultArea>
    </IntelCard>
  );
}

// --------------------------------------------------------------- timeline --

function groupByYear(events: IntelEvent[]): [string, IntelEvent[]][] {
  const m = new Map<string, IntelEvent[]>();
  for (const e of events) {
    const y =
      e.year == null || e.year === "" ? "Undated" : String(e.year);
    const arr = m.get(y) ?? [];
    arr.push(e);
    m.set(y, arr);
  }
  return [...m.entries()].sort((a, b) => {
    const na = Number(a[0]);
    const nb = Number(b[0]);
    const aNum = a[0] !== "Undated" && Number.isFinite(na);
    const bNum = b[0] !== "Undated" && Number.isFinite(nb);
    if (aNum && bNum) return na - nb;
    if (aNum) return -1;
    if (bNum) return 1;
    return a[0].localeCompare(b[0]);
  });
}

function TimelineCard({
  projectId,
  docs,
  docsError,
  nameOf,
}: {
  projectId: string;
  docs: ProjectDocument[];
  docsError?: unknown;
  nameOf: NameOf;
}) {
  const { selected, toggle, payload } = useDocSelection();
  const [query, setQuery] = useState("");
  const run = useMutation({
    mutationFn: () =>
      sydneyApi.projectTimeline(projectId, {
        ...payload,
        ...(query.trim() ? { query: query.trim() } : {}),
      }),
  });
  const res = run.data;
  const events = res?.events ?? [];
  const groups = groupByYear(events);
  const skipped = skippedNote(res?.skipped);

  return (
    <IntelCard
      icon={<History size={16} />}
      title="Build timeline"
      desc="Extract dated events from project documents, grouped by year. Heuristic date matching — verify against sources."
    >
      <DocPicker
        docs={docs}
        selected={selected}
        disabled={run.isPending}
        error={docsError}
        onToggle={(id) => {
          toggle(id);
          run.reset();
        }}
      />
      <Field
        label="Filter (optional)"
        hint="Only keep lines containing these terms — leave blank for all dated lines"
      >
        <input
          className="input"
          maxLength={500}
          value={query}
          disabled={run.isPending}
          placeholder="e.g. treaty, election, sanctions…"
          onChange={(e) => {
            setQuery(e.target.value);
            run.reset();
          }}
        />
      </Field>
      <div className="row">
        <button
          type="button"
          className="btn primary sm"
          disabled={run.isPending}
          onClick={() => run.mutate()}
        >
          {run.isPending ? "Building…" : "Build timeline"}
        </button>
      </div>
      <ResultArea
        pending={run.isPending}
        error={run.error}
        onRetry={() => run.mutate()}
      >
        {res && (
          <div className="stack" style={{ gap: "var(--space-3)" }}>
            <p className="xs muted" style={{ margin: 0 }}>
              {events.length} event{events.length === 1 ? "" : "s"}
              {res.documents != null &&
                ` from ${res.documents} document${res.documents === 1 ? "" : "s"}`}
              . {skipped}
            </p>
            {!events.length ? (
              <Empty icon={<History size={24} />} title="No dated events found">
                No date patterns matched in the selected documents
                {query.trim() ? " for this filter" : ""}.
              </Empty>
            ) : (
              groups.map(([year, evs]) => (
                <div key={year}>
                  <p
                    className="xs faint"
                    style={{
                      margin: "var(--space-2) 0 var(--space-1)",
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                    }}
                  >
                    {year}
                  </p>
                  <ol
                    className="stack"
                    style={{
                      gap: "var(--space-2)",
                      listStyle: "none",
                      margin: 0,
                      padding: 0,
                    }}
                  >
                    {evs.map((e, i) => (
                      <li
                        key={i}
                        className="card row"
                        style={{
                          gap: "var(--space-3)",
                          padding: "var(--space-3) var(--space-4)",
                        }}
                      >
                        <span
                          className="badge"
                          style={{ flexShrink: 0 }}
                        >
                          {e.date || year}
                        </span>
                        <span
                          className="small"
                          style={{ flex: 1, minWidth: 0 }}
                        >
                          {e.text}
                        </span>
                        <span
                          className="xs faint"
                          style={{ flexShrink: 0, maxWidth: "10rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {nameOf(e.document_id)}
                          {e.chunk_ref ? ` · ${e.chunk_ref}` : ""}
                        </span>
                      </li>
                    ))}
                  </ol>
                </div>
              ))
            )}
            {res.note && (
              <p className="xs faint" style={{ margin: 0 }}>
                {res.note}
              </p>
            )}
          </div>
        )}
      </ResultArea>
    </IntelCard>
  );
}

// -------------------------------------------------------- contradictions --

function ContradictionPairs({
  pairs,
  nameOf,
}: {
  pairs: IntelContradiction[];
  nameOf: NameOf;
}) {
  if (!pairs.length) {
    return (
      <Empty icon={<Scale size={24} />} title="No contradictions found">
        No cross-document disagreements detected in the selected documents.
      </Empty>
    );
  }
  return (
    <div className="stack" style={{ gap: "var(--space-3)" }}>
      {pairs.map((p, i) => (
        <div
          key={i}
          className="card stack"
          style={{
            padding: "var(--space-4)",
            borderLeft: `3px solid ${p.severity === "review" ? "var(--warn)" : "var(--border)"}`,
          }}
        >
          <div className="row between">
            <span className="small">
              <b>{nameOf(p.doc_a)}</b>{" "}
              <span className="faint">vs</span>{" "}
              <b>{nameOf(p.doc_b)}</b>
            </span>
            <span className={severityBadge(p.severity)}>
              {p.severity || "info"}
            </span>
          </div>
          <div className="grid grid-2" style={{ gap: "var(--space-3)" }}>
            {(
              [
                [nameOf(p.doc_a), p.text_a],
                [nameOf(p.doc_b), p.text_b],
              ] as const
            ).map(([label, text], j) => (
              <div
                key={j}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  padding: "var(--space-3)",
                  minWidth: 0,
                }}
              >
                <p
                  className="xs faint"
                  style={{ margin: "0 0 var(--space-1)" }}
                >
                  {label}
                </p>
                <p
                  className="small"
                  style={{ margin: 0, overflowWrap: "anywhere" }}
                >
                  {text || "—"}
                </p>
              </div>
            ))}
          </div>
          {p.reason && (
            <p className="xs muted" style={{ margin: 0 }}>
              Flagged: {p.reason}
            </p>
          )}
          {!!p.shared_terms?.length && (
            <div className="row" style={{ gap: 4 }}>
              {p.shared_terms.map((t) => (
                <span key={t} className="badge">
                  {t}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ContradictionsCard({
  projectId,
  docs,
  docsError,
  nameOf,
}: {
  projectId: string;
  docs: ProjectDocument[];
  docsError?: unknown;
  nameOf: NameOf;
}) {
  const { selected, toggle, payload } = useDocSelection();
  const run = useMutation({
    mutationFn: () =>
      sydneyApi.projectContradictions(projectId, { ...payload }),
  });
  const res = run.data;
  const pairs = res?.pairs ?? [];
  const skipped = skippedNote(res?.skipped);

  return (
    <IntelCard
      icon={<Scale size={16} />}
      title="Find contradictions"
      desc="Surface candidate cross-document disagreements for human review. Heuristic — overlap plus negation/sentiment markers does not prove either side is wrong."
    >
      <DocPicker
        docs={docs}
        selected={selected}
        disabled={run.isPending}
        error={docsError}
        onToggle={(id) => {
          toggle(id);
          run.reset();
        }}
      />
      <div className="row">
        <button
          type="button"
          className="btn primary sm"
          disabled={run.isPending}
          onClick={() => run.mutate()}
        >
          {run.isPending ? "Scanning…" : "Find contradictions"}
        </button>
      </div>
      <ResultArea
        pending={run.isPending}
        error={run.error}
        onRetry={() => run.mutate()}
      >
        {res && (
          <div className="stack" style={{ gap: "var(--space-3)" }}>
            <p className="xs muted" style={{ margin: 0 }}>
              {res.count ?? pairs.length} candidate
              {(res.count ?? pairs.length) === 1 ? "" : "s"}
              {res.documents != null &&
                ` across ${res.documents} document${res.documents === 1 ? "" : "s"}`}
              . {skipped}
            </p>
            <ContradictionPairs pairs={pairs} nameOf={nameOf} />
            {res.note && (
              <p className="xs faint" style={{ margin: 0 }}>
                {res.note}
              </p>
            )}
          </div>
        )}
      </ResultArea>
    </IntelCard>
  );
}

// ---------------------------------------------------------------- findings --

function FindingsCard({
  projectId,
  nameOf,
}: {
  projectId: string;
  nameOf: NameOf;
}) {
  const [want, setWant] = useState(false);
  const q = useQuery({
    queryKey: ["intel-findings", projectId],
    queryFn: () => sydneyApi.getFindings(projectId),
    enabled: want,
    retry: 1,
  });
  const f = q.data;
  const claims = f?.claims ?? [];
  const pairs = f?.contradictions ?? [];

  return (
    <IntelCard
      icon={<ListChecks size={16} />}
      title="Findings"
      desc="Canvas claims joined with their evidence links, staleness flags and contradiction candidates."
    >
      <div className="row">
        <button
          type="button"
          className="btn primary sm"
          disabled={q.isFetching}
          onClick={() => (want ? void q.refetch() : setWant(true))}
        >
          <RefreshCw size={13} />
          {q.isFetching
            ? "Loading…"
            : want
              ? "Refresh findings"
              : "View findings"}
        </button>
      </div>
      {!want && !f && (
        <p className="xs muted" style={{ margin: 0 }}>
          Load the aggregated findings view for this project.
        </p>
      )}
      {q.isLoading && <SkeletonRows n={3} />}
      {q.error && (
        <div className="stack" style={{ maxWidth: 640 }}>
          <ErrorBox error={q.error} />
          <div>
            <button className="btn sm" onClick={() => void q.refetch()}>
              Try again
            </button>
          </div>
        </div>
      )}
      {f && (
        <div className="stack" style={{ gap: "var(--space-3)" }}>
          <div className="row" style={{ gap: 6 }}>
            <span className="badge accent">
              {f.claim_count ?? claims.length} claims
            </span>
            <span className="badge warn">
              {f.stale_claims ?? 0} stale
            </span>
            <span className="badge danger">
              {f.unevidenced_claims ?? 0} unevidenced
            </span>
            <span className="badge">
              {f.contradiction_count ?? pairs.length} contradictions
            </span>
          </div>
          {!claims.length && !pairs.length ? (
            <Empty
              icon={<ListChecks size={24} />}
              title="No findings yet"
            >
              Add claim items to the canvas and link evidence to see findings
              here.
            </Empty>
          ) : (
            <>
              {claims.length > 0 && (
                <div className="stack" style={{ gap: "var(--space-2)" }}>
                  {claims.map((c, i) => {
                    const evidenced = (c.evidence_count ?? 0) > 0;
                    return (
                      <div
                        key={c.id ?? i}
                        style={{
                          border: "1px solid var(--border)",
                          borderLeft: evidenced
                            ? "1px solid var(--border)"
                            : "3px solid var(--danger)",
                          borderRadius: "var(--radius)",
                          padding: "var(--space-3) var(--space-4)",
                          minWidth: 0,
                        }}
                      >
                        <div className="row" style={{ gap: 6 }}>
                          <span
                            className="small"
                            style={{ flex: 1, minWidth: 0 }}
                          >
                            {c.text}
                          </span>
                          {c.status && (
                            <span className="badge">{c.status}</span>
                          )}
                          {evidenced ? (
                            <span className="badge ok">
                              {c.evidence_count} evidence
                            </span>
                          ) : (
                            <span className="badge danger">unevidenced</span>
                          )}
                          {c.stale && (
                            <span className="badge warn">stale</span>
                          )}
                        </div>
                        {!!c.evidence?.length && (
                          <div
                            className="xs muted"
                            style={{
                              marginTop: "var(--space-2)",
                              display: "grid",
                              gap: 2,
                            }}
                          >
                            {c.evidence.map((ev, j) => (
                              <div key={j}>
                                — {nameOf(ev.document_id)}
                                {ev.chunk_id ? ` (${ev.chunk_id})` : ""}
                                {ev.note ? ` · ${ev.note}` : ""}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              {pairs.length > 0 && (
                <div className="stack" style={{ gap: "var(--space-2)" }}>
                  <p className="small" style={{ margin: 0 }}>
                    <b>Contradiction candidates</b>{" "}
                    <span className="badge">{pairs.length}</span>
                  </p>
                  <div className="table-wrap canvas-findings-table">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Document A</th>
                          <th>Document B</th>
                          <th>Excerpt A</th>
                          <th>Excerpt B</th>
                          <th>Reason</th>
                          <th>Severity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pairs.map((p, i) => (
                          <tr key={i}>
                            <td className="small">
                              <b>{nameOf(p.doc_a)}</b>
                            </td>
                            <td className="small">
                              <b>{nameOf(p.doc_b)}</b>
                            </td>
                            <td className="small">{excerpt(p.text_a)}</td>
                            <td className="small">{excerpt(p.text_b)}</td>
                            <td className="small">{p.reason || "—"}</td>
                            <td>
                              <span className={severityBadge(p.severity)}>
                                {p.severity || "info"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </IntelCard>
  );
}

// ------------------------------------------------------------------ panel --

export function IntelPanel({ projectId }: { projectId: string }) {
  const docsQ = useProjectDocuments(projectId);
  const flags = useSydneyFlags();
  const canCompare = flags.on("sydney_summaries_v1");
  const docs = docsQ.data ?? [];
  const docsError = docsQ.error;
  const nameOf: NameOf = (id) => docName(docs, id);

  return (
    <div className="stack" style={{ gap: "var(--space-4)" }}>
      {docsQ.isLoading ? (
        <SkeletonRows n={3} />
      ) : (
        <>
          {docsError ? (
            <ErrorBox error={docsError} />
          ) : null}
          <CompareCard
            projectId={projectId}
            docs={docs}
            docsError={docsError}
            nameOf={nameOf}
            canCompare={canCompare}
          />
          <TimelineCard
            projectId={projectId}
            docs={docs}
            docsError={docsError}
            nameOf={nameOf}
          />
          <ContradictionsCard
            projectId={projectId}
            docs={docs}
            docsError={docsError}
            nameOf={nameOf}
          />
          <FindingsCard projectId={projectId} nameOf={nameOf} />
        </>
      )}
    </div>
  );
}
