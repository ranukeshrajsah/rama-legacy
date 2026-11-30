import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

// Logs in once via the API and persists the session cookie as storageState
// for the whole e2e project. When E2E_USER/E2E_PASS are unset it still writes
// an empty state file so dependent tests can load and self-skip.

const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const STATE = path.resolve("e2e/.auth/state.json");

test("authenticate", async ({ page }) => {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  if (!USER || !PASS) {
    fs.writeFileSync(STATE, JSON.stringify({ cookies: [], origins: [] }));
    // pass (not skip): dependent projects must still run — anonymous probes
    // need no session and authenticated layers self-skip on 401/403.
    return;
  }
  const res = await page.request.post("/api/auth/login", {
    data: { username: USER, password: PASS, remember: true },
  });
  expect(res.ok(), `login failed: ${res.status()} ${await res.text()}`).toBeTruthy();
  await page.context().storageState({ path: STATE });
});
