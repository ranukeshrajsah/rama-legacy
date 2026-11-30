import { describe, it, expect } from "vitest";
import { turnsFromMessages, stripQA, seededShuffle, cleanFollowUps } from "../pages/Chat";
import { docTree } from "../pages/Knowledge";

// minimal shapes matching the real types loosely
describe("turnsFromMessages", () => {
  it("pairs user+assistant into turns", () => {
    const t = turnsFromMessages([
      { role: "user", text: "Q1" }, { role: "assistant", text: "A1", data: { sources: [{ id: "s1" }] } },
      { role: "user", text: "Q2" }, { role: "assistant", text: "A2", data: {} },
    ] as any);
    expect(t).toHaveLength(2);
    expect(t[0].question).toBe("Q1"); expect(t[0].answer).toBe("A1");
    expect(t[0].sources).toHaveLength(1);
    expect(t[1].question).toBe("Q2");
  });
  it("flags unanswered trailing user message", () => {
    const t = turnsFromMessages([{ role: "user", text: "orphan" }] as any);
    expect(t).toHaveLength(1); expect(t[0].error).toBeTruthy();
  });
});

describe("stripQA", () => {
  it("strips Q:/A: wrapper when question matches", () => {
    expect(stripQA("Q: hello\nA: world", "hello")).toBe("world");
  });
  it("returns text unchanged otherwise", () => {
    expect(stripQA("plain text", "other")).toBe("plain text");
  });
});

describe("seededShuffle", () => {
  it("is deterministic for same seed", () => {
    const a = seededShuffle([1, 2, 3, 4, 5], 42);
    const b = seededShuffle([1, 2, 3, 4, 5], 42);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5]);
  });
  it("differs across seeds (usually)", () => {
    const a = seededShuffle([1, 2, 3, 4, 5, 6, 7, 8], 1);
    const b = seededShuffle([1, 2, 3, 4, 5, 6, 7, 8], 2);
    expect(a).not.toEqual(b);
  });
});

describe("cleanFollowUps", () => {
  it("keeps clean standalone questions", () => {
    expect(cleanFollowUps([
      "What are the key risks?",
      "Can you give a concrete example?",
      "- How does this connect to practice?",
    ])).toEqual([
      "What are the key risks?",
      "Can you give a concrete example?",
      "How does this connect to practice?",
    ]);
  });
  it("drops retrieved chunk fragments and markdown artifacts", () => {
    expect(cleanFollowUps([
      "onsequences:* three boxes — radi?",
      "hypothetical future. Its structure... SPIK?",
      "plain statement without a question mark",
      "A very long fragment ".repeat(1) + "x".repeat(200) + "?",
      "multi\nline\nchunk?",
      "rule --- break?",
      "math $x^2$ inline?",
    ])).toEqual([]);
  });
  it("dedupes case-insensitively and caps at 4", () => {
    const many = Array.from({ length: 8 }, (_, i) => `Follow up number ${i}?`);
    const out = cleanFollowUps([...many, "FOLLOW UP NUMBER 0?"]);
    expect(out).toHaveLength(4);
    expect(new Set(out.map((s) => s.toLowerCase())).size).toBe(out.length);
  });
  it("handles null/undefined/empty", () => {
    expect(cleanFollowUps(null)).toEqual([]);
    expect(cleanFollowUps(undefined)).toEqual([]);
    expect(cleanFollowUps([])).toEqual([]);
  });
});

describe("docTree", () => {
  it("nests docs into folder tree", () => {
    const docs = [
      { name: "a/b/one.txt" }, { name: "a/two.txt" }, { name: "root.txt" },
    ] as any;
    const root = docTree(docs);
    expect(root.docs).toHaveLength(1);
    expect(root.folders.get("a")!.docs).toHaveLength(1);
    expect(root.folders.get("a")!.folders.get("b")!.docs).toHaveLength(1);
  });
});
