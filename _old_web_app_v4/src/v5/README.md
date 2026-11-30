# V5 — frontend surface (WP-07 structured renderer)


> **Repository classification:** Frozen legacy frontend archive; reference only, not the canonical or active web UI. **Scope:** Archived frontend v5.

`renderer/` — block-schema answer renderer behind the
`v5.structured_renderer` flag (`GET /api/v5/flags`; localStorage override
`rama.v5.structured_renderer` = `on`/`off` for dev). Flag OFF → the V4
ReactMarkdown path renders, unchanged.

- `types.ts` — `V5Block` union (heading/paragraph/list/code/table/citation).
- `blocks.ts` — total `markdownToBlocks()` parser (never throws).
- `inline.ts` — inline tokenizer (bold/italic/code/link/`[Kn]` cite) +
  `safeHref` scheme allowlist.
- `render.tsx` — `V5Answer` (pure) + `V5AwareAnswer` (flag gate + fallback).
- `flags.ts` — `useV5Flag`/`useV5StructuredRenderer` hooks.
- `v5.css` — scoped styles under `.v5-answer`.

Citations: `[K1]`-style ids render as superscript chips calling `onCite`;
ids absent from `citationIds` render as plain `[K1]` text.

---

*Last updated: 2026-11-27*
