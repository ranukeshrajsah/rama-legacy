import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/test-results",
  timeout: 60_000,
  retries: 0,
  use: { baseURL: process.env.E2E_BASE ?? "http://127.0.0.1:8798", headless: true },
  projects: [
    // One login per run: auth.setup.ts stores the session cookie once and the
    // smoke suite reuses it — the backend rate-limits /api/auth/login to
    // ~10/min, so per-test logins are not viable.
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "e2e",
      // anchored: /smoke\.spec\.ts/ alone would also match v4_smoke.spec.ts
      testMatch: /\/smoke\.spec\.ts$/,
      dependencies: ["setup"],
      use: { storageState: "e2e/.auth/state.json" },
    },
    {
      // V4 smoke gate (audit QA-002): required on every push/PR. The
      // unauthenticated layer needs no session; the authenticated layer
      // self-skips when E2E_USER/E2E_PASS are unset.
      name: "v4",
      testMatch: /\/v4_smoke\.spec\.ts$/,
      dependencies: ["setup"],
      use: { storageState: "e2e/.auth/state.json" },
    },
  ],
});
