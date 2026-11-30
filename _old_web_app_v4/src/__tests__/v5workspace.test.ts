// WP-09 workspace — pure state-logic tests (no DOM, no fetch).
import { describe, it, expect } from "vitest";
import {
  WORKSPACE_FLAG_KEYS, WORKSPACE_LS_KEY,
  normalizeV5Flags, workspaceEnabled, workspaceEnabledFromFlags,
  surfaceFromLocation, surfaceToSearch,
  normalizeJobsStatus, normalizeJob, jobIsCancellable, statusBadgeClass,
  researchRunId, researchRunTitle, RESEARCH_RUNNING,
  normalizeV5Capabilities, normalizeStudioPublications,
  studioReportId, studioReportTitle,
} from "../v5/workspace/state";

describe("normalizeV5Flags", () => {
  it("reads the /api/v5/flags envelope shape", () => {
    const flags = normalizeV5Flags({
      flags: {
        "v5.universal_shell": { enabled: true, default: false },
        "v5.resource_contracts": { enabled: false },
        "v5.shelf_notes": true,
      },
      schema_version: "v5.contracts/1",
    });
    expect(flags["v5.universal_shell"]).toBe(true);
    expect(flags["v5.resource_contracts"]).toBe(false);
    expect(flags["v5.shelf_notes"]).toBe(true);
  });
  it("tolerates a bare flag map and null payloads", () => {
    expect(normalizeV5Flags({ "v5.workspace": { enabled: true } })["v5.workspace"]).toBe(true);
    expect(normalizeV5Flags(null)).toEqual({});
    expect(normalizeV5Flags("nope")).toEqual({});
    expect(normalizeV5Flags({ flags: "bad" })).toEqual({});
  });
});

describe("workspaceEnabled", () => {
  it("enables on v5.universal_shell or v5.workspace", () => {
    expect(workspaceEnabledFromFlags({ "v5.universal_shell": true })).toBe(true);
    expect(workspaceEnabledFromFlags({ "v5.workspace": true })).toBe(true);
    expect(workspaceEnabledFromFlags({ "v5.resource_contracts": true })).toBe(false);
    expect(workspaceEnabledFromFlags({})).toBe(false);
  });
  it("localStorage override wins both ways", () => {
    expect(workspaceEnabled({}, "1")).toBe(true);
    expect(workspaceEnabled({ "v5.universal_shell": true }, "0")).toBe(false);
    expect(workspaceEnabled({ "v5.universal_shell": true }, null)).toBe(true);
    expect(WORKSPACE_LS_KEY).toBe("rama.v5.workspace");
    expect(WORKSPACE_FLAG_KEYS).toContain("v5.universal_shell");
  });
});

describe("surfaceFromLocation / surfaceToSearch", () => {
  it("prefers ?surface= over hash", () => {
    expect(surfaceFromLocation("?surface=research", "#chat")).toBe("research");
    expect(surfaceFromLocation("", "#knowledge")).toBe("knowledge");
    expect(surfaceFromLocation("", "")).toBe("chat");
    expect(surfaceFromLocation("?surface=activity&x=1", "")).toBe("activity");
  });
  it("round-trips through URLSearchParams", () => {
    const s = surfaceToSearch("research");
    expect(s).toBe("?surface=research");
    expect(surfaceFromLocation(s, "")).toBe("research");
  });
});

describe("normalizeJobsStatus", () => {
  it("normalizes the real GET /api/sydney/jobs envelope", () => {
    const status = normalizeJobsStatus({
      enabled: true, workers: 2, running: true,
      jobs: [{
        job_id: "abc-123", kind: "sydney.ingest_document", status: "running",
        stage: "parse", progress: 0.4, attempts: 1, max_attempts: 3,
        priority: 0, idempotency_key: null, cancel_requested: false,
        payload: {},
      }],
    });
    expect(status.enabled).toBe(true);
    expect(status.workers).toBe(2);
    expect(status.jobs).toHaveLength(1);
    expect(status.jobs[0].job_id).toBe("abc-123");
    expect(status.jobs[0].progress).toBe(0.4);
    expect(jobIsCancellable(status.jobs[0])).toBe(true);
  });
  it("tolerates a bare array and missing meta", () => {
    const status = normalizeJobsStatus([{ id: "j1", kind: "k", status: "succeeded" }]);
    expect(status.jobs[0].job_id).toBe("j1");
    expect(status.jobs[0].status).toBe("succeeded");
    expect(jobIsCancellable(status.jobs[0])).toBe(false);
  });
  it("handles null/garbage payloads", () => {
    expect(normalizeJobsStatus(null).jobs).toEqual([]);
    expect(normalizeJobsStatus({}).enabled).toBe(true);
    expect(normalizeJob({}).job_id).toBe("");
  });
});

describe("statusBadgeClass", () => {
  it("maps lifecycle statuses to badge classes", () => {
    expect(statusBadgeClass("succeeded")).toBe("ok");
    expect(statusBadgeClass("ready")).toBe("ok");
    expect(statusBadgeClass("failed")).toBe("danger");
    expect(statusBadgeClass("cancelled")).toBe("danger");
    expect(statusBadgeClass("running")).toBe("warn");
    expect(statusBadgeClass("queued")).toBe("warn");
    expect(statusBadgeClass("mystery")).toBe("");
    expect(statusBadgeClass(null)).toBe("");
  });
});

describe("research helpers", () => {
  it("extracts run id and title tolerantly", () => {
    expect(researchRunId({ run_id: "r1" })).toBe("r1");
    expect(researchRunId({ id: "r2" })).toBe("r2");
    expect(researchRunId({})).toBe("");
    expect(researchRunTitle({ query: "EU AI Act" })).toBe("EU AI Act");
    expect(researchRunTitle({ question: "Q?" })).toBe("Q?");
    expect(researchRunTitle({})).toBe("Untitled run");
  });
  it("running set covers pipeline states", () => {
    expect(RESEARCH_RUNNING.has("queued")).toBe(true);
    expect(RESEARCH_RUNNING.has("succeeded")).toBe(false);
  });
});

describe("studio normalizers", () => {
  it("normalizeV5Capabilities reads the /api/v5/capabilities envelope", () => {
    const caps = normalizeV5Capabilities({
      schema_version: "v5.capabilities/1",
      capabilities: [
        { id: "chat.local", kind: "chat", provider: "local", status: "available",
          locality: "local", enabled: true, description: "d" },
        { id: "provider.rerank", kind: "rerank", provider: "unassigned",
          status: "declared-only", locality: "unknown", enabled: null },
      ],
      providers: [
        { name: "local-llm", source: "model-manager", locality: "local",
          capabilities: ["chat.local"], meta: { engine: "llama_cpp" } },
      ],
      counts: { total: 2, available: 1, declared_only: 1 },
    });
    expect(caps.schemaVersion).toBe("v5.capabilities/1");
    expect(caps.counts).toEqual({ total: 2, available: 1, declaredOnly: 1 });
    expect(caps.capabilities).toHaveLength(2);
    expect(caps.capabilities[0].id).toBe("chat.local");
    expect(caps.capabilities[1].status).toBe("declared-only");
    expect(caps.capabilities[1].enabled).toBeNull();
    expect(caps.providers[0].name).toBe("local-llm");
    expect(caps.providers[0].capabilities).toEqual(["chat.local"]);
  });

  it("normalizeV5Capabilities tolerates partial and empty payloads", () => {
    const empty = normalizeV5Capabilities(null);
    expect(empty.capabilities).toEqual([]);
    expect(empty.providers).toEqual([]);
    expect(empty.counts.total).toBe(0);
    // bare capability array still yields specs
    const bare = normalizeV5Capabilities([{ id: "x.y", status: "available" }]);
    expect(bare.capabilities.map((c) => c.id)).toEqual(["x.y"]);
    // counts fall back to computed values when absent
    const noCounts = normalizeV5Capabilities({
      capabilities: [{ id: "a", status: "available" }, { id: "b", status: "declared-only" }],
    });
    expect(noCounts.counts.total).toBe(2);
    expect(noCounts.counts.available).toBe(1);
    expect(noCounts.counts.declaredOnly).toBe(1);
  });

  it("normalizeStudioPublications reads {items} and bare arrays", () => {
    const pubs = normalizeStudioPublications({
      items: [
        { id: "pub1", object_type: "report", object_id: "rpt1", title: "Brief",
          visibility: "private", status: "published", current_version: 3,
          created_at: "2026-01-01T00:00:00Z" },
        { publication_id: "pub2", title: "Second" },
      ],
    });
    expect(pubs).toHaveLength(2);
    expect(pubs[0].id).toBe("pub1");
    expect(pubs[0].current_version).toBe(3);
    expect(pubs[1].id).toBe("pub2");
    expect(normalizeStudioPublications([{ id: "p" }])).toHaveLength(1);
    expect(normalizeStudioPublications("junk")).toEqual([]);
    expect(normalizeStudioPublications({ items: [{ title: "no id" }] })).toEqual([]);
  });

  it("studioReportId/studioReportTitle handle both id shapes", () => {
    expect(studioReportId({ id: "rpt_1" })).toBe("rpt_1");
    expect(studioReportId({ report_id: "rpt_2" })).toBe("rpt_2");
    expect(studioReportId({})).toBe("");
    expect(studioReportTitle({ title: "My report" })).toBe("My report");
    expect(studioReportTitle({ name: "Named" })).toBe("Named");
    expect(studioReportTitle({})).toBe("Untitled report");
  });
});
