// V5 WP-07 — structured renderer block schema.
//
// Typed block model for chat/answer rendering. The parser
// (blocks.ts) converts markdown-ish answer text into these blocks; the
// renderer (render.tsx) maps each block to a consistent React component.
// Inline citation refs ([K1] style) are resolved to superscript chips by
// the renderer — unresolved ids degrade to plain text, never crash.

export type V5HeadingLevel = 1 | 2 | 3 | 4;

export type V5Block =
  | { type: "heading"; level: V5HeadingLevel; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "code"; lang?: string; code: string }
  | { type: "table"; header: string[]; rows: string[][] }
  | { type: "citation"; ids: string[] };

/** Canonical citation id shape: K followed by 1-3 digits (matches the
 *  legacy `[Kn]` inline convention used by the V4 markdown renderer). */
export const CITATION_RE = /\[K\d{1,3}\]/g;
export const CITATION_ID_RE = /^K\d{1,3}$/;
