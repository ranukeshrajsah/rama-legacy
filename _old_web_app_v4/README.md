# Rama V4 — Legacy Frontend


> **Repository classification:** Retained legacy frontend; not the primary web UI. **Scope:** Rama V4 visual design and frontend.

The V4 design is retained because it remains useful to the user. The local
Launchpad lists it under **Old Frontends** at `http://127.0.0.1:8798/` as an
open-only link. Clicking it opens the existing URL; it does not start or
restart a server. The URL is served by the local Rama backend when that
backend's `RAMA_FRONTEND_DIST` points to the V4 build.

Rama V5 is the primary product. Its frontend lives in
[`rama-platform/frontend/`](../rama-platform/frontend/README.md), runs at
`http://localhost:5173/` in development, and sends API requests to the V5
backend at `http://127.0.0.1:8798`. The backend remains the authority for
identity, API access, and durable state; the V4 design does not get a separate
backend or independent data store.

When running the V4 source in Vite, its `/api` and `/v1` proxy defaults to
`http://127.0.0.1:8798` (`RAMA_DEV_BACKEND` can override this). The V4
development server is not started by Launchpad; the legacy Launchpad entry
only opens the backend-served V4 build.

---

*Last updated: 2026-11-28*
