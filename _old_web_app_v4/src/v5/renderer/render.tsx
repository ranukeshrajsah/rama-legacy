// V5 WP-07 — structured block renderer for chat/answer text.
//
// V5Answer: pure component — markdown-ish text → V5Block[] → consistent
//   typed components. Citations ([Kn]) render as superscript chips when
//   resolved; unresolved ids render as plain text (never a crash).
// V5AwareAnswer: self-contained flag gate — renders V5Answer only when the
//   v5.structured_renderer flag is ON (server flag or localStorage
//   override); otherwise renders `fallback` (the V4 markdown path), so
//   flag-OFF behavior is byte-for-byte identical to today.

import { memo, useMemo, type ReactNode } from "react";
import { markdownToBlocks } from "./blocks";
import { safeHref, tokenizeInline, type InlineToken } from "./inline";
import { useV5StructuredRenderer } from "./flags";
import type { V5Block } from "./types";
import "./v5.css";

export interface CitationHandlers {
  onCite: (id: string) => void;
  /** Ids known to resolve (e.g. the turn's sources). undefined → every
   *  well-formed [Kn] ref is treated as resolved. */
  citationIds?: ReadonlySet<string>;
}

function citeResolved(id: string, ids?: ReadonlySet<string>): boolean {
  return ids === undefined || ids.has(id);
}

function Inline({ text, ctx, keyPrefix }: { text: string; ctx: CitationHandlers; keyPrefix: string }) {
  const tokens = useMemo(() => tokenizeInline(text), [text]);
  return (
    <>
      {tokens.map((t: InlineToken, i: number) => {
        const k = `${keyPrefix}:${i}`;
        switch (t.kind) {
          case "bold":
            return <strong key={k}>{t.text}</strong>;
          case "italic":
            return <em key={k}>{t.text}</em>;
          case "code":
            return <code key={k} className="v5-inline-code">{t.text}</code>;
          case "link": {
            const href = safeHref(t.href);
            if (!href) return <span key={k}>{t.text}</span>;
            return (
              <a key={k} href={href} target="_blank" rel="noopener noreferrer">
                {t.text}
              </a>
            );
          }
          case "cite":
            if (!citeResolved(t.id, ctx.citationIds)) {
              // Unresolved citation id → render the literal ref, plainly.
              return <span key={k}>[{t.id}]</span>;
            }
            return (
              <sup key={k} className="v5-cite-wrap">
                <button
                  type="button"
                  className="v5-cite"
                  onClick={() => ctx.onCite(t.id)}
                  aria-label={`Source ${t.id}`}
                >
                  {t.id.slice(1)}
                </button>
              </sup>
            );
          default:
            return <span key={k}>{t.text}</span>;
        }
      })}
    </>
  );
}

function BlockView({ block, ctx, index }: { block: V5Block; ctx: CitationHandlers; index: number }) {
  switch (block.type) {
    case "heading": {
      const Tag = (`h${Math.min(block.level, 4)}`) as "h1" | "h2" | "h3" | "h4";
      return (
        <Tag className={`v5-block v5-h v5-h${block.level}`}>
          <Inline text={block.text} ctx={ctx} keyPrefix={`b${index}`} />
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p className="v5-block v5-p">
          <Inline text={block.text} ctx={ctx} keyPrefix={`b${index}`} />
        </p>
      );
    case "list": {
      const items = block.items.map((item, i) => (
        <li key={i}>
          <Inline text={item} ctx={ctx} keyPrefix={`b${index}.${i}`} />
        </li>
      ));
      return block.ordered ? (
        <ol className="v5-block v5-list">{items}</ol>
      ) : (
        <ul className="v5-block v5-list">{items}</ul>
      );
    }
    case "code":
      return (
        <pre className="v5-block v5-code">
          {block.lang && <span className="v5-code-lang">{block.lang}</span>}
          <code>{block.code}</code>
        </pre>
      );
    case "table":
      return (
        <div className="v5-block v5-table-wrap">
          <table className="v5-table">
            <thead>
              <tr>
                {block.header.map((h, i) => (
                  <th key={i}>
                    <Inline text={h} ctx={ctx} keyPrefix={`b${index}.h${i}`} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>
                      <Inline text={cell} ctx={ctx} keyPrefix={`b${index}.${r}.${c}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "citation":
      return (
        <div className="v5-block v5-cite-line">
          {block.ids.map((id) =>
            citeResolved(id, ctx.citationIds) ? (
              <sup key={id} className="v5-cite-wrap">
                <button
                  type="button"
                  className="v5-cite"
                  onClick={() => ctx.onCite(id)}
                  aria-label={`Source ${id}`}
                >
                  {id.slice(1)}
                </button>
              </sup>
            ) : (
              <span key={id}>[{id}]</span>
            ),
          )}
        </div>
      );
  }
}

/** Structured answer renderer — flag-agnostic; the caller (or
 *  V5AwareAnswer) decides when it is used. */
export const V5Answer = memo(function V5Answer({
  text,
  onCite,
  citationIds,
}: {
  text: string;
  onCite: (id: string) => void;
  citationIds?: ReadonlySet<string>;
}) {
  const blocks = useMemo(() => markdownToBlocks(text), [text]);
  if (!blocks.length) return null;
  const ctx: CitationHandlers = { onCite, citationIds };
  return (
    <div className="answer v5-answer">
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} ctx={ctx} index={i} />
      ))}
    </div>
  );
});

/** Flag-gated wrapper: renders the V5 structured renderer only when the
 *  `v5.structured_renderer` flag is enabled (GET /api/v5/flags, with the
 *  documented localStorage overrides). While flags load, or when the flag
 *  is off, renders `fallback` — the existing V4 markdown answer — so the
 *  default path is unchanged. */
export const V5AwareAnswer = memo(function V5AwareAnswer({
  text,
  onCite,
  citationIds,
  fallback,
}: {
  text: string;
  onCite: (id: string) => void;
  citationIds?: ReadonlySet<string>;
  fallback: ReactNode;
}) {
  const { enabled } = useV5StructuredRenderer();
  if (!enabled) return <>{fallback}</>;
  return <V5Answer text={text} onCite={onCite} citationIds={citationIds} />;
});
