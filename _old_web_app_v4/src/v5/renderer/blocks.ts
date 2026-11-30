// V5 WP-07 — markdown-ish text → typed V5Block[] parser.
//
// Deliberately small and total: every input string produces a valid block
// list (possibly a single paragraph). No throwing on malformed input —
// unrecognized constructs degrade to paragraph text. Supported constructs:
//   # .. #### headings, ``` fenced code, -/*/+ and 1. lists, GFM pipe
//   tables, lines consisting solely of [Kn] citation refs, blockquotes
//   (rendered as plain paragraphs), and everything else as paragraphs.
//   Inline formatting ([Kn], **bold**, *italic*, `code`, [t](url)) is
//   tokenized separately by inline.ts / render.tsx.

import { CITATION_ID_RE, type V5Block, type V5HeadingLevel } from "./types";

const HEADING_RE = /^(#{1,4})\s+(.*)$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*\d{1,9}[.)]\s+(.*)$/;
const FENCE_RE = /^```([^\s`]*)\s*$/;
const QUOTE_RE = /^>\s?(.*)$/;
const TABLE_SEP_RE = /^\s*\|?[\s:|-]+\|?\s*$/;
const CITATION_LINE_RE = /^(\[K\d{1,3}\]\s*)+$/;

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split("|").map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  return TABLE_SEP_RE.test(line) && line.includes("-");
}

function citationIds(line: string): string[] {
  const ids: string[] = [];
  const re = /\[(K\d{1,3})\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) ids.push(m[1]);
  return ids;
}

/** Parse answer text into typed blocks. Always returns ≥1 block for
 *  non-empty input; empty/whitespace input returns []. */
export function markdownToBlocks(md: string): V5Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: V5Block[] = [];
  let i = 0;

  const flushParagraph = (buf: string[]) => {
    const text = buf.join("\n").trim();
    if (text) blocks.push({ type: "paragraph", text });
    buf.length = 0;
  };

  const para: string[] = [];
  let listBuf: { ordered: boolean; items: string[] } | null = null;
  const flushList = () => {
    if (listBuf && listBuf.items.length) {
      blocks.push({ type: "list", ordered: listBuf.ordered, items: listBuf.items });
    }
    listBuf = null;
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block.
    const fence = FENCE_RE.exec(line);
    if (fence) {
      flushParagraph(para); flushList();
      const lang = fence[1] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE_RE.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // consume closing fence (or EOF)
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    // Table: current line has a pipe and the next is a separator row.
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushParagraph(para); flushList();
      const header = splitTableRow(line);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim() !== "") {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }

    // Heading.
    const h = HEADING_RE.exec(line);
    if (h) {
      flushParagraph(para); flushList();
      blocks.push({ type: "heading", level: h[1].length as V5HeadingLevel, text: h[2].trim() });
      i += 1;
      continue;
    }

    // Citation-only line: one or more [Kn] refs.
    if (CITATION_LINE_RE.test(line.trim()) && line.trim() !== "") {
      flushParagraph(para); flushList();
      blocks.push({ type: "citation", ids: citationIds(line) });
      i += 1;
      continue;
    }

    // Lists.
    const ul = UL_RE.exec(line);
    const ol = OL_RE.exec(line);
    if (ul || ol) {
      flushParagraph(para);
      const ordered = !!ol && !ul;
      if (!listBuf || listBuf.ordered !== ordered) {
        flushList();
        listBuf = { ordered, items: [] };
      }
      listBuf.items.push((ol ? ol[1] : ul![1]).trim());
      i += 1;
      continue;
    }

    // Blockquote → paragraph (marker stripped).
    const q = QUOTE_RE.exec(line);
    if (q) {
      flushList();
      para.push(q[1]);
      i += 1;
      continue;
    }

    // Blank line ends paragraph accumulation.
    if (line.trim() === "") {
      flushParagraph(para); flushList();
      i += 1;
      continue;
    }

    // Default: accumulate paragraph lines.
    flushList();
    para.push(line);
    i += 1;
  }

  flushParagraph(para);
  flushList();
  return blocks;
}

/** True when `id` looks like a canonical citation id (K + digits). */
export function isCitationId(id: string): boolean {
  return CITATION_ID_RE.test(id);
}
