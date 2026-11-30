import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { markdownToBlocks, isCitationId } from "../v5/renderer/blocks";
import { tokenizeInline, safeHref } from "../v5/renderer/inline";
import { V5Answer } from "../v5/renderer/render";
import type { V5Block } from "../v5/renderer/types";

const md = (s: string) => markdownToBlocks(s);

describe("markdownToBlocks — parsing", () => {
  it("parses headings at levels 1-4", () => {
    const b = md("# Title\n## Sub\n### Third\n#### Fourth");
    expect(b.map((x) => x.type)).toEqual(["heading", "heading", "heading", "heading"]);
    expect((b[0] as Extract<V5Block, { type: "heading" }>).level).toBe(1);
    expect((b[3] as Extract<V5Block, { type: "heading" }>).level).toBe(4);
    expect((b[0] as Extract<V5Block, { type: "heading" }>).text).toBe("Title");
  });

  it("parses unordered and ordered lists", () => {
    const b = md("- one\n- two\n1. first\n2. second");
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ type: "list", ordered: false, items: ["one", "two"] });
    expect(b[1]).toMatchObject({ type: "list", ordered: true, items: ["first", "second"] });
  });

  it("parses fenced code with language", () => {
    const b = md("```ts\nconst x = 1;\n```");
    expect(b).toEqual([{ type: "code", lang: "ts", code: "const x = 1;" }]);
  });

  it("parses an unclosed fence to EOF without throwing", () => {
    const b = md("```py\nx = 2");
    expect(b[0]).toMatchObject({ type: "code", lang: "py" });
  });

  it("parses GFM pipe tables", () => {
    const b = md("| Name | Age |\n| --- | ---: |\n| Ann | 3 |\n| Bo | 4 |");
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({
      type: "table",
      header: ["Name", "Age"],
      rows: [["Ann", "3"], ["Bo", "4"]],
    });
  });

  it("parses citation-only lines into citation blocks", () => {
    const b = md("See below.\n\n[K1] [K2]\n");
    expect(b[b.length - 1]).toEqual({ type: "citation", ids: ["K1", "K2"] });
  });

  it("merges consecutive plain lines into one paragraph", () => {
    const b = md("line one\nline two\n\nnew para");
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ type: "paragraph", text: "line one\nline two" });
  });

  it("strips blockquote markers into paragraphs", () => {
    const b = md("> quoted text");
    expect(b[0]).toMatchObject({ type: "paragraph", text: "quoted text" });
  });

  it("returns [] for empty/whitespace input", () => {
    expect(md("")).toEqual([]);
    expect(md("   \n\n  ")).toEqual([]);
  });

  it("malformed input never throws and yields blocks", () => {
    const junk = ["```", "|", "###", "- ", "[K999999999999]", "\\| weird", "#no-space", "\u0000\u0001"].join("\n");
    expect(() => md(junk)).not.toThrow();
    expect(md(junk).length).toBeGreaterThan(0);
  });
});

describe("isCitationId", () => {
  it("accepts K+digits, rejects others", () => {
    expect(isCitationId("K1")).toBe(true);
    expect(isCitationId("K123")).toBe(true);
    expect(isCitationId("K1234")).toBe(false);
    expect(isCitationId("X1")).toBe(false);
    expect(isCitationId("K")).toBe(false);
  });
});

describe("tokenizeInline", () => {
  it("splits bold/italic/code/link/cite tokens", () => {
    const t = tokenizeInline("a **b** *c* `d` [x](https://e.com) [K7] end");
    expect(t.map((x) => x.kind)).toEqual(["text", "bold", "text", "italic", "text", "code", "text", "link", "text", "cite", "text"]);
    expect(t.find((x) => x.kind === "cite")).toMatchObject({ id: "K7" });
    expect(t.find((x) => x.kind === "link")).toMatchObject({ href: "https://e.com" });
  });

  it("leaves unmatched brackets as text", () => {
    const t = tokenizeInline("[not a link] and [K12");
    expect(t.every((x) => x.kind === "text")).toBe(true);
  });
});

describe("safeHref", () => {
  it("allows http(s)/mailto only", () => {
    expect(safeHref("https://a.b/c")).toBe("https://a.b/c");
    expect(safeHref("http://a.b")).toBe("http://a.b");
    expect(safeHref("mailto:x@y.z")).toBe("mailto:x@y.z");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("data:text/html,x")).toBeNull();
    expect(safeHref("/relative")).toBeNull();
  });
});

describe("V5Answer rendering", () => {
  const render = (text: string, citationIds?: ReadonlySet<string>) =>
    renderToStaticMarkup(createElement(V5Answer, { text, onCite: () => {}, citationIds }));

  it("renders typed block elements", () => {
    const html = render("# Hi\n\npara **bold**\n\n- a\n- b\n\n```\ncode\n```");
    expect(html).toContain("v5-h1");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<ul");
    expect(html).toContain("v5-code");
  });

  it("renders resolved citations as chips and unresolved as plain text", () => {
    const html = render("Claim [K1] and [K2].", new Set(["K1"]));
    expect(html).toContain('class="v5-cite"');
    expect(html).toContain(">1</button>");
    expect(html).toContain("[K2]");
    expect(html).not.toContain('aria-label="Source K2"');
  });

  it("renders citation-only block lines as chips", () => {
    const html = render("text\n\n[K3]\n");
    expect(html).toContain("v5-cite-line");
    expect(html).toContain(">3</button>");
  });

  it("returns empty markup for empty input", () => {
    expect(render("")).toBe("");
  });

  it("sanitizes unsafe link schemes", () => {
    const html = render("[click](javascript:alert(1))");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("click");
  });
});
