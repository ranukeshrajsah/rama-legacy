# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: smoke.spec.ts >> sydney workspace e2e >> overview → collection references persist across reload
- Location: e2e/smoke.spec.ts:140:3

# Error details

```
Error: login failed: 429 {"detail":"Too many requests. Slow down and try again shortly."}

expect(received).toBeTruthy()

Received: false
```

# Test source

```ts
  1   | import { test, expect, request as pwRequest, type Page } from "@playwright/test";
  2   | import path from "node:path";
  3   | 
  4   | // Sydney workspace E2E: login → project → upload → index → ask → refs →
  5   | // chat → link → branch → export → admin System tab.
  6   | // Requires the backend on :8798 with sydney flags on and a test account
  7   | // (E2E_USER / E2E_PASS env vars; the whole file is skipped when unset).
  8   | // Model-dependent steps self-skip when /api/models/status reports loaded=false.
  9   | 
  10  | const USER = process.env.E2E_USER;
  11  | const PASS = process.env.E2E_PASS;
  12  | const BASE = process.env.E2E_BASE ?? "http://127.0.0.1:8798";
  13  | const FIXTURE = path.resolve("e2e/fixtures/e2e-notes.txt");
  14  | 
  15  | test.skip(!USER || !PASS, "set E2E_USER/E2E_PASS to run");
  16  | 
  17  | // Shared state across the serial tests in this file (same worker, in order).
  18  | let projectId = "";
  19  | let projectTitle = "";
  20  | let documentId = "";
  21  | let chatId = "";
  22  | const chatIds: string[] = [];
  23  | 
  24  | async function login(page: Page) {
  25  |   const res = await page.request.post("/api/auth/login", {
  26  |     data: { username: USER, password: PASS, remember: true },
  27  |   });
> 28  |   expect(res.ok(), `login failed: ${res.status()} ${await res.text()}`).toBeTruthy();
      |                                                                         ^ Error: login failed: 429 {"detail":"Too many requests. Slow down and try again shortly."}
  29  | }
  30  | 
  31  | async function apiJson(page: Page, url: string) {
  32  |   const res = await page.request.get(url);
  33  |   if (!res.ok()) return null;
  34  |   return res.json().catch(() => null);
  35  | }
  36  | 
  37  | test.describe("sydney workspace e2e", () => {
  38  |   test("login → projects page → create project → open it", async ({ page }) => {
  39  |     test.setTimeout(90_000);
  40  |     await login(page);
  41  |     await page.goto("/projects");
  42  |     await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  43  |     await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
  44  | 
  45  |     projectTitle = `E2E Sydney ${Date.now()}`;
  46  |     await page.getByRole("button", { name: "New project" }).click();
  47  |     await page.getByLabel("Title").fill(projectTitle);
  48  | 
  49  |     const created = page.waitForResponse(
  50  |       (r) => r.url().includes("/api/sydney/workspace/projects") && r.request().method() === "POST",
  51  |     );
  52  |     await page.getByRole("button", { name: "Create project" }).click();
  53  |     const res = await created;
  54  |     expect(res.ok(), `create project failed: ${res.status()}`).toBeTruthy();
  55  |     const body = await res.json();
  56  |     projectId = body.project_id ?? body.id ?? "";
  57  |     expect(projectId, "project_id missing from create response").toBeTruthy();
  58  | 
  59  |     // The dialog closes and the new card appears in the grid.
  60  |     await page.getByRole("link", { name: projectTitle }).click();
  61  |     await page.waitForURL(new RegExp(`/projects/${projectId}`));
  62  |     await expect(page.getByRole("heading", { name: projectTitle })).toBeVisible();
  63  |   });
  64  | 
  65  |   test("documents tab → upload fixture → index → status badge", async ({ page }) => {
  66  |     test.skip(!projectId, "no project created by the previous test");
  67  |     test.setTimeout(150_000);
  68  |     await login(page);
  69  |     await page.goto(`/projects/${projectId}`);
  70  |     await page.getByRole("tab", { name: /^Documents/ }).click();
  71  | 
  72  |     await page.locator("#sydney-document-file").setInputFiles(FIXTURE);
  73  |     await page.getByRole("button", { name: "Upload document" }).click();
  74  |     await expect(page.getByText("Document uploaded.")).toBeVisible({ timeout: 30_000 });
  75  | 
  76  |     const proj = await apiJson(page, `/api/sydney/workspace/projects/${projectId}`);
  77  |     const doc = (proj?.documents ?? []).find((d: { filename?: string }) => d.filename === "e2e-notes.txt");
  78  |     expect(doc, "uploaded document not listed on the project").toBeTruthy();
  79  |     documentId = doc.document_id;
  80  | 
  81  |     // The uploader invalidates the sydney documents query, not the ["project"]
  82  |     // query that feeds this table — reload so the row actually renders.
  83  |     await page.reload();
  84  |     await page.getByRole("tab", { name: /^Documents/ }).click();
  85  |     const row = page.getByRole("row").filter({ hasText: "e2e-notes.txt" });
  86  |     await expect(row).toBeVisible();
  87  |     await row.getByRole("button", { name: "Index", exact: true }).click();
  88  | 
  89  |     // Poll the document status endpoint until a terminal stage or ~60s elapse.
  90  |     // Indexing speed depends on the embedding backend, so a non-terminal but
  91  |     // progressed stage (anything other than "uploaded") is recorded and accepted.
  92  |     let stage = "";
  93  |     const deadline = Date.now() + 60_000;
  94  |     while (Date.now() < deadline) {
  95  |       const st = await apiJson(page, `/api/sydney/workspace/documents/${documentId}/status`);
  96  |       stage = st?.stage ?? stage;
  97  |       if (["indexed", "ready", "failed", "deleted"].includes(stage)) break;
  98  |       await page.waitForTimeout(2_000);
  99  |     }
  100 |     test.info().annotations.push({ type: "document-stage", description: stage || "unknown" });
  101 | 
  102 |     expect(stage, "index request did not move the document off 'uploaded'").not.toBe("uploaded");
  103 |     if (stage === "failed" || stage === "deleted") {
  104 |       throw new Error(`document indexing ended in stage '${stage}'`);
  105 |     }
  106 |     if (stage === "indexed" || stage === "ready") {
  107 |       await expect(row.locator(".badge").filter({ hasText: /Indexed|Ready/ })).toBeVisible({ timeout: 30_000 });
  108 |     }
  109 |   });
  110 | 
  111 |   test("ask tab → question → answer block", async ({ page }) => {
  112 |     test.skip(!projectId, "no project created by the first test");
  113 |     test.setTimeout(180_000);
  114 |     await login(page);
  115 |     await page.goto(`/projects/${projectId}`);
  116 |     await page.getByRole("tab", { name: "Ask", exact: true }).click();
  117 | 
  118 |     await page.locator("#sydney-question").fill("What is the capital of France?");
  119 |     await page.locator(".sydney-ask form").getByRole("button").click();
  120 | 
  121 |     const answer = page.locator(".sydney-answer");
  122 |     const askError = page.locator(".sydney-status-danger");
  123 |     // Generous window: the ask endpoint may spin up retrieval + generation.
  124 |     await expect(answer.or(askError)).toBeVisible({ timeout: 120_000 });
  125 | 
  126 |     if (await askError.isVisible()) {
  127 |       test.info().annotations.push({
  128 |         type: "ask-result",
```