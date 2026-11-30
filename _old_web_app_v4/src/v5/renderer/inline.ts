// V5 WP-07 — inline tokenizer for block text.
//
// Splits a text run into typed tokens: plain text, bold, italic, inline
// code, links, and citation refs ([Kn]). Deliberately regex-scan based —
// no nested/recursive constructs, so output is always finite and safe.
// Links keep their raw href; render.tsx sanitizes the scheme before
// emitting an <a>.

export type InlineToken =
  | { kind: "text"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "italic"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "cite"; id: string };

// Order in the alternation matters: ** before *, citation before generic
// bracketed text (citation has its own token, links require "(...)").
const TOKEN_RE =
  /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|\[K\d{1,3}\])/g;

const CITE_FULL_RE = /^\[K(\d{1,3})\]$/;
const LINK_RE = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/;

export function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text))) {
    if (m.index > last) tokens.push({ kind: "text", text: text.slice(last, m.index) });
    const raw = m[0];
    const cite = CITE_FULL_RE.exec(raw);
    if (cite) {
      tokens.push({ kind: "cite", id: `K${cite[1]}` });
    } else if (raw.startsWith("**")) {
      tokens.push({ kind: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("`")) {
      tokens.push({ kind: "code", text: raw.slice(1, -1) });
    } else if (raw.startsWith("[")) {
      const link = LINK_RE.exec(raw);
      if (link) tokens.push({ kind: "link", text: link[1], href: link[2] });
      else tokens.push({ kind: "text", text: raw });
    } else {
      tokens.push({ kind: "italic", text: raw.slice(1, -1) });
    }
    last = m.index + raw.length;
  }
  if (last < text.length) tokens.push({ kind: "text", text: text.slice(last) });
  return tokens;
}

/** Only http(s)/mailto links become anchors; everything else renders as
 *  plain text (mirrors the sanitize posture of the V4 markdown path). */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^https?:\/\//i.test(h) || /^mailto:/i.test(h)) return h;
  return null;
}
