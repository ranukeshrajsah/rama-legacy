import { describe, it, expect, beforeEach } from "vitest";
import { MessageSquare } from "lucide-react";
import { SurfaceRegistry, sortSurfaces, surfaceFlagEnabled, v5SurfaceRegistry } from "../v5/shell/registry";
import {
  NAV_WIDTH_DEFAULT,
  NAV_WIDTH_MAX,
  NAV_WIDTH_MIN,
  NAV_WIDTH_STEP,
  clampNavWidth,
  nudgeNavWidth,
  readStoredNavCollapsed,
  readStoredNavWidth,
  resizeNavWidth,
} from "../v5/shell/pane";
import type { V5Surface } from "../v5/shell/types";

const Stub = () => null;

function surface(id: string, extra: Partial<V5Surface> = {}): V5Surface {
  return { id, label: id, icon: MessageSquare, component: Stub, ...extra };
}

describe("SurfaceRegistry", () => {
  let reg: SurfaceRegistry;
  beforeEach(() => {
    reg = new SurfaceRegistry();
  });

  it("registers, lists and unregisters surfaces", () => {
    const un = reg.register(surface("chat"));
    reg.register(surface("knowledge"));
    expect(reg.list().map((s) => s.id).sort()).toEqual(["chat", "knowledge"]);
    expect(reg.get("chat")?.label).toBe("chat");
    expect(reg.has("chat")).toBe(true);
    un();
    expect(reg.has("chat")).toBe(false);
    expect(reg.unregister("knowledge")).toBe(true);
    expect(reg.unregister("knowledge")).toBe(false);
  });

  it("rejects duplicate ids while registered", () => {
    reg.register(surface("chat"));
    expect(() => reg.register(surface("chat"))).toThrow(/already registered/);
    // after unregister the id is free again
    reg.unregister("chat");
    expect(() => reg.register(surface("chat"))).not.toThrow();
  });

  it("unregister function is idempotent", () => {
    const un = reg.register(surface("a"));
    un();
    un();
    expect(reg.has("a")).toBe(false);
  });

  it("notifies subscribers on register/unregister", () => {
    let calls = 0;
    const off = reg.subscribe(() => calls++);
    const un = reg.register(surface("x"));
    reg.unregister("x");
    un();
    reg.register(surface("y"));
    expect(calls).toBe(3);
    off();
  });

  it("sorts by section, then order, then label", () => {
    reg.register(surface("b2", { section: "Lib", order: 2 }));
    reg.register(surface("a1", { section: "Work", order: 1 }));
    reg.register(surface("a0", { section: "Work", order: 0 }));
    reg.register(surface("nosec", { label: "Aardvark" }));
    const ids = reg.list().map((s) => s.id);
    // section "" sorts before named sections; named sections alphabetical
    // ("Lib" < "Work"), then order, then label.
    expect(ids).toEqual(["nosec", "b2", "a0", "a1"]);
    expect(sortSurfaces([surface("z"), surface("a")]).map((s) => s.id)).toEqual(["a", "z"]);
  });

  it("list() returns a stable cached snapshot until mutation", () => {
    reg.register(surface("a"));
    const l1 = reg.list();
    const l2 = reg.list();
    expect(l1).toBe(l2);
    reg.register(surface("b"));
    expect(reg.list()).not.toBe(l1);
  });
});

describe("surfaceFlagEnabled", () => {
  it("surfaces without flagKeys are always visible", () => {
    expect(surfaceFlagEnabled(surface("chat"), () => false)).toBe(true);
    expect(surfaceFlagEnabled(surface("chat", { flagKeys: [] }), () => false)).toBe(true);
  });

  it("flagged surfaces require at least one enabled key", () => {
    const s = surface("notes", { flagKeys: ["v5.shelf_notes"] });
    expect(surfaceFlagEnabled(s, () => false)).toBe(false);
    expect(surfaceFlagEnabled(s, (k) => k === "v5.shelf_notes")).toBe(true);
  });

  it("any-of semantics across multiple keys", () => {
    const s = surface("x", { flagKeys: ["v5.a", "v5.b"] });
    expect(surfaceFlagEnabled(s, (k) => k === "v5.b")).toBe(true);
    expect(surfaceFlagEnabled(s, () => false)).toBe(false);
  });
});

describe("default registry singleton", () => {
  it("is a SurfaceRegistry", () => {
    expect(v5SurfaceRegistry).toBeInstanceOf(SurfaceRegistry);
  });
});

describe("pane math", () => {
  it("clamps widths to [MIN, MAX]", () => {
    expect(clampNavWidth(10)).toBe(NAV_WIDTH_MIN);
    expect(clampNavWidth(99999)).toBe(NAV_WIDTH_MAX);
    expect(clampNavWidth(300.4)).toBe(300);
    expect(clampNavWidth(NaN)).toBe(NAV_WIDTH_DEFAULT);
  });

  it("resizeNavWidth applies drag delta then clamps", () => {
    expect(resizeNavWidth(260, 50)).toBe(310);
    expect(resizeNavWidth(260, -500)).toBe(NAV_WIDTH_MIN);
    expect(resizeNavWidth(260, 500)).toBe(NAV_WIDTH_MAX);
  });

  it("nudgeNavWidth handles arrows/Home/End and ignores other keys", () => {
    expect(nudgeNavWidth(260, "ArrowRight")).toBe(260 + NAV_WIDTH_STEP);
    expect(nudgeNavWidth(260, "ArrowLeft")).toBe(260 - NAV_WIDTH_STEP);
    expect(nudgeNavWidth(NAV_WIDTH_MIN, "ArrowLeft")).toBe(NAV_WIDTH_MIN);
    expect(nudgeNavWidth(NAV_WIDTH_MAX, "ArrowRight")).toBe(NAV_WIDTH_MAX);
    expect(nudgeNavWidth(260, "Home")).toBe(NAV_WIDTH_MIN);
    expect(nudgeNavWidth(260, "End")).toBe(NAV_WIDTH_MAX);
    expect(nudgeNavWidth(260, "a")).toBeNull();
    expect(nudgeNavWidth(260, "Enter")).toBeNull();
  });

  it("reads persisted width/collapsed with safe fallbacks", () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null };
    expect(readStoredNavWidth(storage)).toBe(NAV_WIDTH_DEFAULT);
    mem.set("rama.v5.shell.navWidth", "320");
    expect(readStoredNavWidth(storage)).toBe(320);
    mem.set("rama.v5.shell.navWidth", "junk");
    expect(readStoredNavWidth(storage)).toBe(NAV_WIDTH_DEFAULT);
    mem.set("rama.v5.shell.navWidth", "99999");
    expect(readStoredNavWidth(storage)).toBe(NAV_WIDTH_MAX);
    expect(readStoredNavWidth(null)).toBe(NAV_WIDTH_DEFAULT);

    expect(readStoredNavCollapsed(storage)).toBe(false);
    mem.set("rama.v5.shell.navCollapsed", "1");
    expect(readStoredNavCollapsed(storage)).toBe(true);
    expect(readStoredNavCollapsed(null)).toBe(false);
  });
});
