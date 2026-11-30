# Legacy fixes (for the original `webapp/` + `rama_slm/` tree)


> **Repository classification:** Historical patch set for an older app tree; not applied to the canonical platform. **Scope:** Legacy fixes and their test evidence.

If you need to keep the old `http.server` app running while you move to Rama Platform v2, apply this patch to the original repository root:

```bash
cd /path/to/rama_main           # contains webapp/, rama_slm/, config.json, pyproject.toml
patch -p1 --dry-run < 0001-critical-and-high-fixes.patch
patch -p1 < 0001-critical-and-high-fixes.patch
```

On Windows, use `git apply 0001-critical-and-high-fixes.patch` from Git Bash.

## What it changes

| ID | File | Fix |
|----|------|-----|
| C1 | `webapp/routes_extra.py` | `/api/browse` trusted the client `Host` header, so any LAN machine could send `Host: localhost` and list folders. The check now uses the socket peer address (`h.client_address[0]`, loopback only). |
| C1b | `webapp/routes_extra.py` | The path containment check `str(target).startswith(str(root) + "/")` never matched on Windows. It is now `target.is_relative_to(root)`. |
| H1 | `webapp/config_resolver.py` | `_ALLOWED_RET_KEYS` was referenced but never defined, so a `NameError` hit any request that carried per-user retrieval settings. It is now defined as an allowlist of tuning keys. Path and loader keys (`semantic_index`, `embedding_model`, `revision`, `trust_remote_code`) are left out on purpose so they stay admin-only. |
| H2 | `webapp/communication.py` | The hard import of the missing `rama_slm.engines.input_processor` crashed the module on import. The import is now guarded and falls back to `webapp/input_processor_fallback.py`, a new stdlib-only heuristic module. |
| H3 | `pyproject.toml` | Adds the dependencies the code imports but never declared: `cryptography`, `numpy`, `psutil`. Adds the extras `document-import` (`beautifulsoup4`, `ebooklib`), `gguf` (`llama-cpp-python`) and `email` (`resend`). |
| H4 | `config.json` | Replaces the absolute personal path `/Users/northiamran/...` with a project-relative one. Points `knowledge_store` at `rama_data_room/knowledge_source/default`, which is where the data actually is. |

## Verified

Results on Python 3.14 with `pytest --continue-on-collection-errors` against the original `tests/`:

- Before the patch: 48 passed, 18 failed, 45 collection errors.
- After the patch: 78 passed, 18 failed, 42 collection errors. There are no new failures.

The remaining failures and collection errors come from modules that are missing from the tree you shared, such as `rama_slm.corpus_io`, `rama_slm.data.v3_migration`, `rama_coffee_shop`, `generation_limits` and `PySide6`. A patch can't fix those. Rama Platform v2 does not depend on any of them.

## Not patched here (fixed in v2 instead)

- `server.py`: any logged-in member can change the global model; `/api/backend/connect` blocks for 110 s; session tokens double as API keys; no IP login throttle; the trust audit action is always logged as `feedback_trusted`. Fixing these properly needs the restructure described in `AUDIT.md`.
- Feedback TSV rotation drops trusted rows and runs outside the lock.

---

*Last updated: 2026-11-27*
