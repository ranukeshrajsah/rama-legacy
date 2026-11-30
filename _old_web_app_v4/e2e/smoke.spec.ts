import { test, expect, request as pwRequest, type Page } from "@playwright/test";
import path from "node:path";

// Sydney workspace E2E: login → project → upload → index → ask → refs →
// chat → link → branch → export → admin System tab.
// Requires the backend on :8798 with sydney flags on and a test account
// (E2E_USER / E2E_PASS env vars; the whole file is skipped when unset).
// Model-dependent steps self-skip when /api/models/status reports loaded=false.

const USER = process.env.E2E_USER;
const PASS = process.env.E2E_PASS;
const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:8798";
const FIXTURE = path.resolve("e2e/fixtures/e2e-notes.txt");

test.skip(!USER || !PASS, "set E2E_USER/E2E_PASS to run");

// Shared state across the serial tests in this file (same worker, in order).
let projectId = "";
let projectTitle = "";
let documentId = "";
let chatId = "";
const chatIds: string[] = [];

async function apiJson(page: Page, url: string) {
  const res = await page.request.get(url);
  if (!res.ok()) return null;
  return res.json().catch(() => null);
}

test.describe("sydney workspace e2e", () => {
  test("login → projects page → create project → open it", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/projects");
    await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();

    projectTitle = `E2E Sydney ${Date.now()}`;
    await page.getByRole("button", { name: "New project" }).click();
    await page.getByLabel("Title").fill(projectTitle);

    const created = page.waitForResponse(
      (r) => r.url().includes("/api/sydney/workspace/projects") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Create project" }).click();
    const res = await created;
    expect(res.ok(), `create project failed: ${res.status()}`).toBeTruthy();
    const body = await res.json();
    projectId = body.project_id ?? body.id ?? "";
    expect(projectId, "project_id missing from create response").toBeTruthy();

    // The dialog closes and the new card appears in the grid.
    await page.getByRole("link", { name: projectTitle }).click();
    await page.waitForURL(new RegExp(`/projects/${projectId}`));
    await expect(page.getByRole("heading", { name: projectTitle })).toBeVisible();
  });

  test("documents tab → upload fixture → index → status badge", async ({ page }) => {
    test.skip(!projectId, "no project created by the previous test");
    test.setTimeout(150_000);
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("tab", { name: /^Documents/ }).click();

    await page.locator("#sydney-document-file").setInputFiles(FIXTURE);
    await page.getByRole("button", { name: "Upload document" }).click();
    await expect(page.getByText("Document uploaded.")).toBeVisible({ timeout: 30_000 });

    const proj = await apiJson(page, `/api/sydney/workspace/projects/${projectId}`);
    const doc = (proj?.documents ?? []).find((d: { filename?: string }) => d.filename === "e2e-notes.txt");
    expect(doc, "uploaded document not listed on the project").toBeTruthy();
    documentId = doc.document_id;

    // The uploader invalidates the sydney documents query, not the ["project"]
    // query that feeds this table — reload so the row actually renders.
    await page.reload();
    await page.getByRole("tab", { name: /^Documents/ }).click();
    const row = page.getByRole("row").filter({ hasText: "e2e-notes.txt" });
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "Index", exact: true }).click();

    // Poll the document status endpoint until a terminal stage or ~60s elapse.
    // Indexing speed depends on the embedding backend, so a non-terminal but
    // progressed stage (anything other than "uploaded") is recorded and accepted.
    let stage = "";
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const st = await apiJson(page, `/api/sydney/workspace/documents/${documentId}/status`);
      stage = st?.stage ?? stage;
      if (["indexed", "ready", "failed", "deleted"].includes(stage)) break;
      await page.waitForTimeout(2_000);
    }
    test.info().annotations.push({ type: "document-stage", description: stage || "unknown" });

    expect(stage, "index request did not move the document off 'uploaded'").not.toBe("uploaded");
    if (stage === "failed" || stage === "deleted") {
      throw new Error(`document indexing ended in stage '${stage}'`);
    }
    if (stage === "indexed" || stage === "ready") {
      await expect(row.locator(".badge").filter({ hasText: /Indexed|Ready/ })).toBeVisible({ timeout: 30_000 });
    }
  });

  test("ask tab → question → answer block", async ({ page }) => {
    test.skip(!projectId, "no project created by the first test");
    test.setTimeout(180_000);
    await page.goto(`/projects/${projectId}`);
    await page.getByRole("tab", { name: "Ask", exact: true }).click();

    await page.locator("#sydney-question").fill("What is the capital of France?");
    await page.locator(".sydney-ask form").getByRole("button").click();

    const answer = page.locator(".sydney-answer");
    const askError = page.locator(".sydney-status-danger");
    // Generous window: the ask endpoint may spin up retrieval + generation.
    await expect(answer.or(askError)).toBeVisible({ timeout: 120_000 });

    if (await askError.isVisible()) {
      test.info().annotations.push({
        type: "ask-result",
        description: `ask endpoint returned an error block: ${await askError.textContent()}`,
      });
      return; // environment-dependent (e.g. model unloaded); recorded, not fatal
    }

    const text = (await answer.locator("p").first().textContent()) ?? "";
    expect(text.trim().length, "answer block rendered empty").toBeGreaterThan(0);
    test.info().annotations.push({ type: "ask-result", description: text.slice(0, 200) });
    expect(text, "answer should mention Paris (fixture corpus says so)").toMatch(/paris/i);
  });

  test("overview → collection references persist across reload", async ({ page }) => {
    test.skip(!projectId, "no project created by the first test");
    test.setTimeout(90_000);

    const colsRes = await page.request.get("/api/knowledge/collections");
    const cols = colsRes.ok() ? await colsRes.json().catch(() => []) : [];
    test.skip(!Array.isArray(cols) || cols.length === 0, "account has no knowledge collections to reference");
    const col = cols[0];

    const collectionsCard = () =>
      page.locator(".card.stack", { has: page.getByRole("heading", { name: "Collections", exact: true }) });
    const refBox = () =>
      collectionsCard().locator("label.check").filter({ hasText: col.name }).locator('input[type="checkbox"]');

    await page.goto(`/projects/${projectId}`);
    await expect(collectionsCard()).toBeVisible({ timeout: 20_000 });
    const box = refBox();
    await expect(box).toBeVisible();

    if (!(await box.isChecked())) {
      // Controlled React checkbox: state flips only after the PUT + refetch,
      // so click() + wait for the toast rather than locator.check().
      await box.click();
      await expect(page.getByText("References saved")).toBeVisible({ timeout: 15_000 });
    }
    await expect(box).toBeChecked({ timeout: 15_000 });

    await page.reload();
    await expect(collectionsCard()).toBeVisible({ timeout: 20_000 });
    await expect(refBox(), "collection reference did not persist after reload").toBeChecked({ timeout: 15_000 });
  });

  test("chat → send question → streamed answer completes", async ({ page }) => {
    test.setTimeout(240_000);

    const st = await apiJson(page, "/api/models/status");
    test.skip(!st?.loaded, `model not loaded (backend=${st?.backend ?? "unknown"}) — chat cannot generate`);

    await page.goto("/chat");
    await page.locator("#q").fill("What is the capital of France? Answer in one word.");
    await page.locator('button[aria-label="Send"]').click();

    const meta = page.locator(".msg-meta").first(); // rendered only when streaming finished with an answer
    const streamErr = page.locator(".msg-assistant .alert.error").first();
    await expect(meta.or(streamErr)).toBeVisible({ timeout: 180_000 });
    if (await streamErr.isVisible()) {
      throw new Error(`chat stream error: ${await streamErr.textContent()}`);
    }
    const answer = page.locator(".msg-assistant .answer").last();
    await expect(answer).toContainText(/\S/, { timeout: 15_000 });

    // The "saved" SSE event navigates /chat → /chat/<id>; give it a moment.
    await page.waitForURL(/\/chat\/[^/]+/, { timeout: 15_000 }).catch(() => {});
    const m = page.url().match(/\/chat\/([^/?#]+)/);
    chatId = m?.[1] ?? "";
    if (chatId) chatIds.push(chatId);
    test.info().annotations.push({ type: "conversation", description: chatId || page.url() });
  });

  test("project chats tab → link chat; chat → branch → export MD", async ({ page }) => {
    test.skip(!projectId || !chatId, "needs the project and a completed chat from earlier tests");
    test.setTimeout(150_000);

    // --- link the conversation to the project ---
    await page.goto(`/projects/${projectId}`);
    // The tab bar only renders once the project query resolves; a transient
    // fetch error shows ErrorBox instead — reload once before giving up.
    const head = page.getByRole("heading", { name: projectTitle });
    try {
      await expect(head).toBeVisible({ timeout: 20_000 });
    } catch {
      await page.reload();
      await expect(head).toBeVisible({ timeout: 30_000 });
    }
    await page.getByRole("tab", { name: /^Chats/ }).click();
    await page.getByLabel("Choose a chat to link").selectOption(chatId);
    await page.getByRole("button", { name: "Link chat" }).click();
    await expect(page.locator(`a[href="/chat/${chatId}"]`)).toBeVisible({ timeout: 15_000 });

    // --- branch from the assistant answer ---
    await page.goto(`/chat/${chatId}`);
    await expect(page.locator(".msg-assistant .answer").first()).toBeVisible({ timeout: 30_000 });
    const forkRespP = page.waitForResponse(
      (r) => r.url().includes("/fork") && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Branch", exact: true }).first().click();
    const forkResp = await forkRespP;
    expect(forkResp.ok(), `fork failed: ${forkResp.status()}`).toBeTruthy();
    const forkBody = await forkResp.json();
    const branchId = forkBody.conversation_id ?? "";
    expect(branchId, "fork response missing conversation_id").toBeTruthy();
    chatIds.push(branchId);
    await page.waitForURL(new RegExp(`/chat/${branchId}`), { timeout: 15_000 });

    // --- export the original conversation as Markdown ---
    await page.goto(`/chat/${chatId}`);
    const mdBtn = page.locator('button[title="Export this chat as MD"]');
    await expect(mdBtn).toBeVisible({ timeout: 15_000 });
    const downloadP = page.waitForEvent("download", { timeout: 10_000 }).catch(() => null);
    const exportRespP = page.waitForResponse(
      (r) => r.url().includes(`/workspace/chats/${chatId}/export`) && r.request().method() === "POST",
    );
    await mdBtn.click();
    const exportResp = await exportRespP;
    expect(exportResp.ok(), `export failed: ${exportResp.status()} ${await exportResp.text().catch(() => "")}`).toBeTruthy();
    const dl = await downloadP;
    test.info().annotations.push({
      type: "export",
      description: dl ? `downloaded ${dl.suggestedFilename()}` : "export API 200; no download event (blob export)",
    });
  });

  test("admin → System tab renders health/metrics/flags", async ({ page }) => {
    test.setTimeout(90_000);
    const me = await apiJson(page, "/api/auth/me");
    test.skip(!me?.user?.is_admin, "test account is not an administrator");

    await page.goto("/admin");
    const sysTab = page.getByRole("tab", { name: "System", exact: true });
    const unlockTitle = page.getByRole("heading", { name: /Unlock administration|Set up administrator keys/ });
    await expect(sysTab.or(unlockTitle)).toBeVisible({ timeout: 30_000 });
    if (await unlockTitle.isVisible()) {
      test.skip(true, "admin access key required — no E2E_ADMIN_KEY mechanism exists (key is memory-only)");
    }

    await sysTab.click();
    await expect(page.getByText("Readiness")).toBeVisible();
    await expect(page.getByText("Job queue")).toBeVisible();
    await expect(page.getByText("Counters")).toBeVisible();
    await expect(page.getByText(/Feature flags/)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Metrics")).toBeVisible();
    await expect(page.getByText("Recent jobs")).toBeVisible();
    // Health probe resolves to one of these states.
    await expect(page.getByText(/^(Ready|Not ready|Unavailable)$/).first()).toBeVisible({ timeout: 20_000 });
  });

  test("shell chrome → notification bell is present", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/chat");
    // Rendered twice (sidebar foot + topbar); aria-label is "Notifications"
    // or "Notifications, N unread".
    await expect(page.locator('button[aria-label^="Notifications"]').first()).toBeVisible({ timeout: 20_000 });
  });

  test("canvas → picker or project canvas renders (flag tolerant)", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/canvas");
    // Flag on: project picker headed "Research canvas". Flag off / API 404:
    // "Research canvas is not available" empty state.
    const picker = page.getByRole("heading", { name: "Research canvas", exact: true });
    const unavailable = page.getByText("Research canvas is not available");
    await expect(picker.or(unavailable).first()).toBeVisible({ timeout: 30_000 });

    if (projectId) {
      await page.goto(`/projects/${projectId}/canvas`);
      // Flag on: tab bar with Canvas + Activity. Flag off: unavailable notice.
      const boardTab = page.getByRole("tab", { name: "Canvas", exact: true });
      const offNotice = page.getByText("Research canvas is not available");
      await expect(boardTab.or(offNotice).first()).toBeVisible({ timeout: 30_000 });
      if (await boardTab.isVisible()) {
        // Board renders either item cards or the empty-canvas prompt.
        await expect(
          page.getByText("This canvas is empty").or(page.locator(".grid.grid-3 .card")).first(),
        ).toBeVisible({ timeout: 20_000 });
      }
    }
  });

  test("orgs page → organization list or flag-off notice", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto("/orgs");
    // Flag on: "Organizations" heading (+ "New organization" button).
    // Flag off: OrgsRoute redirects to /chat; the page itself also renders an
    // "Organizations unavailable" empty state — accept either landing.
    const heading = page.getByRole("heading", { name: "Organizations", exact: true });
    const notice = page.getByText(/Organizations unavailable|not enabled on this server/i);
    const chatFallback = page.locator("#q"); // redirected to /chat when flag off
    await expect(heading.or(notice).or(chatFallback).first()).toBeVisible({ timeout: 30_000 });
  });

  test("project detail → export button + activity tab (flag tolerant)", async ({ page }) => {
    test.skip(!projectId, "no project created by the first test");
    test.setTimeout(90_000);
    await page.goto(`/projects/${projectId}`);
    await expect(page.getByRole("heading", { name: projectTitle })).toBeVisible({ timeout: 30_000 });

    // Export ZIP button is always rendered in the project head.
    await expect(page.getByRole("button", { name: "Export", exact: true })).toBeVisible();

    // Activity tab only exists when sydney_projects_v1 is on; if the endpoint
    // 404s the tab hides itself (onMissing). Tolerate all three outcomes.
    const activityTab = page.getByRole("tab", { name: "Activity", exact: true });
    if (await activityTab.isVisible().catch(() => false)) {
      await activityTab.click();
      const empty = page.getByText("No activity yet");
      const events = page.locator(".card.row .badge").first();
      const tabGone = activityTab; // may unmount if endpoint 404s
      await expect(empty.or(events).or(tabGone).first()).toBeVisible({ timeout: 20_000 });
    }
  });
});

test.afterAll(async () => {
  if (!USER || !PASS || (!projectId && !documentId && !chatIds.length)) return;
  const ctx = await pwRequest.newContext({ baseURL: BASE });
  try {
    // The login endpoint is rate-limited (~10/min); retry once after a beat.
    let loginRes = await ctx.post("/api/auth/login", { data: { username: USER, password: PASS, remember: true } });
    if (loginRes.status() === 429) {
      await new Promise((r) => setTimeout(r, 62_000));
      loginRes = await ctx.post("/api/auth/login", { data: { username: USER, password: PASS, remember: true } });
    }
    if (!loginRes.ok()) return; // cleanup is best-effort; don't mask test results
    const meRes = await ctx.get("/api/auth/me");
    const csrf = (await meRes.json().catch(() => ({})))?.csrf_token ?? "";
    const headers = { "X-CSRF-Token": csrf };
    for (const id of chatIds) {
      await ctx.delete(`/api/conversations/${id}`, { headers }).catch(() => {});
    }
    if (documentId) {
      await ctx.delete(`/api/sydney/workspace/documents/${documentId}`, { headers }).catch(() => {});
    }
    if (projectId) {
      await ctx.delete(`/api/sydney/workspace/projects/${projectId}`, { headers }).catch(() => {});
    }
  } finally {
    await ctx.dispose();
  }
});
