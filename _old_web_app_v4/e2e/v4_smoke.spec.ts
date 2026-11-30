import { test, expect, type Page } from "@playwright/test";

// V4 smoke gate (audit QA-002): runs on every push/PR — not nightly-only.
//
// Layer 1 (always runs, no credentials):
//   - every probed /api/v4 route denies anonymous callers (401/403/404 —
//     never 200 with data);
//   - V4 pages render the login screen for signed-out visitors.
//
// Layer 2 (runs when E2E_USER/E2E_PASS produced a session via auth.setup):
//   - each V4 page either renders its heading (v4_core_v1 on) or redirects
//     to /chat (feature off) — never a blank page or 500.

const V4_API_PATHS = [
  "/api/v4/health",
  "/api/v4/missions",
  "/api/v4/web/sources",
  "/api/v4/graph/stats",
  "/api/v4/governance/overview",
  "/api/v4/research/runs",
];

// [route, heading regex when the V4 surface is enabled]
const V4_PAGES: Array<[string, RegExp]> = [
  ["/missions", /missions/i],
  ["/agents", /agent runs/i],
  ["/research", /research/i],
  ["/graph", /knowledge graph/i],
  ["/memory", /memory/i],
  ["/monitors", /monitors/i],
  ["/workflows", /workflows/i],
  ["/reports", /reports/i],
];

async function v4Available(page: Page): Promise<boolean> {
  const res = await page.request.get("/api/v4/health");
  if (!res.ok()) return false;
  const body = await res.json().catch(() => null);
  return body?.enabled === true;
}

test.describe("v4 api — anonymous access denied", () => {
  for (const path of V4_API_PATHS) {
    test(`GET ${path} rejects anonymous callers`, async ({ request }) => {
      const res = await request.get(path);
      expect(
        [401, 403, 404],
        `${path} returned ${res.status()} for an anonymous caller`,
      ).toContain(res.status());
    });
  }

  test("v4 pages show the login screen when signed out", async ({ page }) => {
    await page.goto("/missions");
    // the auth gate may render the username field via a wrapping <label>;
    // match the input itself to stay robust across label structure changes.
    await expect(
      page.locator('input[autocomplete="username"], input[type="password"]').first(),
      "signed-out visitor should get the login form on /missions",
    ).toBeVisible({ timeout: 15_000 });
  });
});

test.describe("v4 pages — authenticated smoke", () => {
  // Requires the session cookie written by auth.setup.ts (E2E_USER/E2E_PASS).
  // When those env vars are unset the storage state is empty and every test
  // here self-skips after the health probe returns 401.
  test.beforeEach(async ({ page }) => {
    // /api/auth/me answers 200 {user:null} for anonymous callers — the
    // session check must inspect the body, not the status code.
    const res = await page.request.get("/api/auth/me");
    const body = await res.json().catch(() => ({}));
    test.skip(
      res.status() === 401 || res.status() === 403 || !body?.user,
      "no authenticated session (set E2E_USER/E2E_PASS)",
    );
  });

  for (const [route, heading] of V4_PAGES) {
    test(`${route} renders or degrades to /chat`, async ({ page }) => {
      await page.goto(route);
      const available = await v4Available(page);
      if (available) {
        // V4 enabled: the page heading must render (not a redirect, not 500).
        await expect(
          page.getByRole("heading", { name: heading }).first(),
          `${route} should render its page heading when v4 is enabled`,
        ).toBeVisible({ timeout: 15_000 });
      } else {
        // V4 disabled: V4Route redirects to /chat.
        await page.waitForURL(/\/chat/, { timeout: 15_000 });
      }
    });
  }
});
