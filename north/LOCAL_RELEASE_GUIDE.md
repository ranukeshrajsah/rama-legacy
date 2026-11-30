
## New runtime deps (webapp attachments/voice/branching)
- pypdf==7.1.0 (BSD) — PDF text extraction
- cryptography==50.0.2 (Apache-2.0/BSD) — AES-256 PDF decryption
- EbookLib==0.18 (AGPL-3.0) — EPUB parsing
- beautifulsoup4==4.13.4 (MIT) — EPUB HTML→text
- Frontend: vendored d3 3.0.0 bundle + axe.min.js (ISC) — no CDN

## Rama Coffee Shop (RCS)

- Launch: `./.venv/bin/python -m rama_coffee_shop.rcs` (rama-shell UI)
- Package: `rama_coffee_shop/rcs_app/` — modular split of the former
  `rcs_standalone.py` (archived in `ignore/`)
- Tests: `./.venv/bin/python -m pytest tests/rcs_app/ -q`
- Audit: `reports/report_1000.md`
