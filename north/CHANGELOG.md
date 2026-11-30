# Changelog

## 2026-11-22 — app.js modularization complete (M-xx split finished)

- **app.js:** 3,977 → ~1,005 lines (orchestrator only). New modules:
  - `chatstate.js` — shared `chatState = {chats, activeChatId}` store + chat persistence helpers
  - `speech.js` — `createSpeech`: read-aloud, sentence highlighting, dictation
  - `chat.js` — `createChat`: chat list/search, message+conversation rendering, turn-tree, generate/submit/regenerate, feedback dialog, command palette, find-in-chat, select-to-ask
  - `account.js` — `createAccount`: all auth/account forms, workspace restore, profile/prefs/sessions/memory/delete, logout
- **sw.js:** precache `SHELL` covers all modules (+ previously-missing `state.js`/`flags.js`); cache bumped to `rama-shell-v2`
- **Latent fixes:** `_branchCount` implemented (was called, never defined — chat list would crash); `attachments.js` missing `S`/`flag` imports; `models.js` dead `loadModel` dep (startup ReferenceError); `setContactVerificationStatus` moved admin.js→account.js; `LIGHT_THEMES` exported from theme.js; broken `api()`/`toast?.()` handler; per-row `beforeunload` listener leak
- **Earlier this session (backend):** services → `webapp/services/core.py`, `ConfigResolver`, `ROUTE_AUTH`, staged `generate()`, user-tree migration, ETag/304 static caching, metrics daily series, accounts/security hardening
- **Verified:** 172 pytest green; `node --check` all modules; playwright smoke — guest + verified-user login, chat render, command palette, 0 pageerrors

## 2026-11-22 — Knowledge corpus expansion to 802 records

- **Store:** `rama_data_room/knowledge_store/default/knowledge_store_default.jsonl` grew 106 → 802 records (+696): 300 general-knowledge, 100 physics, 100 philosophy, 100 chemistry, 100 medicine (all schema-compatible `knowledge.qa` records)
- **Source mirror:** `knowledge_source_default.jsonl` synced to identical 802 records (was stale at 106)
- **Answer floors:** all generated records ≥300 words (physics ≥800, philosophy ≥400); 10 short original answers expanded to ≥300
- **Dedup:** 4 reversed "A vs B"/"B vs A" duplicate questions removed; IDs renumbered sequential `know_001`–`know_806`→`know_802`
- **Concept map:** `_CM_STOP` extended with question-template boilerplate ("difference", "explain", "terms"…) — node labels now surface real concepts
- **Tests:** `tests/test_knowledge_retrieval.py` — 12 tests (store validity, BM25 recall@5 across 10 topic queries, answer-length floor)
- **Verified:** BM25 index builds in 0.12s at 802 docs, ~11ms/query, recall@5 15/15 on targeted queries; concept map 200 nodes/212 edges in 0.1s


## 2026-11-21 — Phase 1–5 feature flags + attachments + voice + branching + concept map

- **Flags:** `flags.js`/`flags.py` — `attachments_v2`, `voice_dictation`, `turn_tree`, `concept_map_viz` (all default off; localStorage UI override, server pref for routes)
- **Body limits:** `_body(max_bytes)` per-route; 413 + `_BodyTooLarge`; `_UPLOAD_SEM` (2 concurrent uploads → 503)
- **Concept map:** vendored d3-force/zoom/drag/selection 3.0.0 bundle (68.5KB, `vendor/VENDOR.md`); SVG renderer `concept-map.js`, chips fallback
- **Voice:** Web Speech dictation (en-US, 60s cap, permission toast); read-aloud per-sentence `Intl.Segmenter` + `.speaking` highlight + 0.75/1/1.25× speed
- **PDF/EPUB:** `webapp/attachments/` parser (pypdf 7.1.0 + cryptography 50.0.2 AES, ebooklib 0.18, bs4 4.13.4); upload/unlock/status/delete routes; password flow (3-attempt lock); scanned-PDF reject; BM25 chunk retrieval
- **Turn-tree:** message `id`/`parent_id`/`schema_v:2`, `active_leaf_id`, lazy migration, versions[]→siblings, sibling navigator, Save & branch, flag-off read-only + 409 guard

## 2026-11-21 — Web UI overhaul (report.md execution)

### Fixes
- Composer no longer stays disabled after a generation error (model-loaded vs phase state)
- Admin workspace renders into correct elements; dead Refresh buttons wired
- Pinned chats sort first; folder grouping stable
- "Continue" uses correct message field; admin dialog Cancel works
- Member-only nav hidden for guests/basic; avatar photo↔initials revert fixed
- Undefined `--pl`/`--pm` spacing tokens defined; 12px text floor; disabled-button styles
- `esc()` defined — workspace views no longer throw ReferenceError
- Chat history cleared from localStorage on logout; internal server paths removed from UI copy
- Send without a model shows a toast; stream bubble can't paint into another chat
- Color-blind filters relabeled as simulations; root font respects browser default
- Ctrl+F no longer hijacks native find in dialogs/inputs; `/` focuses chat search; `?` shows shortcuts

### Features
- In-app dialogs replace all `prompt()`/`confirm()` (incl. multi-line edit)
- Incremental transcript rendering + rAF-batched streaming + sticky scroll
- Per-chat dirty sync with retry/backoff; resilient login (allSettled); lazy chat load
- Answer versions ‹ › on regenerate; Retry button on errors; deep links `#/c/<id>`
- Read-only config banner; explicit "Save as config"; unified theme store; real recovery flow
- Touch-accessible chat actions; keyboard-operable drawer resizer; `role="log"` transcript
- One-click server security: CSP headers, browse allowlist, current-password check, trust_remote_code warnings
- Diagnostics collapsed behind "Details"; density preference applies; semantic badge shown

### Tests
- `tests/test_webapp_smoke.py` — 6 pytest checks (assets, status, stream, CSP, browse allowlist)
