import { describe, it, expect } from "vitest";
import { chunkMarkdown, extractFrontmatter, MAX_CHUNK_CHARS } from "../src/kernel/corpus/chunk.js";

const META = { relPath: "a/b.md", vault: "v", realm: "business" as const };

describe("extractFrontmatter", () => {
  it("extracts unquoted inline-array tags and title from real-corpus-style frontmatter", () => {
    const fm = extractFrontmatter("---\ntags: [orchestrator, seo]\nrealm: stamm-modules\n---\n# Standing Orders\nbody");
    expect(fm.tags).toEqual(["orchestrator", "seo"]);
  });

  it("never throws on malformed or absent frontmatter", () => {
    expect(extractFrontmatter("---\n:::garbage\n---\nbody").tags).toEqual([]);
    expect(extractFrontmatter("no frontmatter at all").tags).toEqual([]);
  });
});

describe("chunkMarkdown", () => {
  it("splits on headings and records the heading path and start line", () => {
    const text = "# Title\nintro\n## Alpha\naaa\n## Beta\nbbb\n### Beta-child\nccc";
    const chunks = chunkMarkdown(text, META);
    expect(chunks.map((c) => c.heading)).toEqual(["Title", "Title > Alpha", "Title > Beta", "Title > Beta > Beta-child"]);
    expect(chunks[0].title).toBe("Title");
    expect(chunks[2].text).toContain("bbb");
    expect(chunks[3].startLine).toBe(7);
  });

  it("splits oversize sections on paragraph boundaries under MAX_CHUNK_CHARS", () => {
    const para = "p".repeat(900);
    const text = "# T\n" + [para, para, para, para].join("\n\n");
    for (const c of chunkMarkdown(text, META)) expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  });

  it("is deterministic (same input, same output, twice)", () => {
    const t = "---\ntags: [x]\n---\n# A\nb\n## C\nd";
    expect(chunkMarkdown(t, META)).toEqual(chunkMarkdown(t, META));
  });

  it("does not leak the closing frontmatter fence as a spurious empty-heading chunk", () => {
    const text = "---\ntags: [x]\n---\n# A\nb\n## C\nd";
    const chunks = chunkMarkdown(text, META);
    expect(chunks.some((c) => c.heading === "" && c.text.trim() === "---")).toBe(false);
    expect(chunks[0].heading).toBe("A");
    expect(chunks[0].startLine).toBe(4);
  });

  it("hard-splits an oversize single-paragraph block with no blank-line boundary", () => {
    const text = "# T\n" + "p".repeat(5000);
    const chunks = chunkMarkdown(text, META);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
    const totalPs = chunks.reduce((n, c) => n + (c.text.match(/p/g)?.length ?? 0), 0);
    expect(totalPs).toBe(5000);
  });

  it("splits an oversize single-newline list under MAX_CHUNK_CHARS", () => {
    const items = Array.from({ length: 80 }, (_, i) => `- item ${i} with some extra padding text here`).join("\n");
    const text = "# T\n" + items;
    const chunks = chunkMarkdown(text, META);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
  });

  it("prefers frontmatter title over a leading H2 when there is no H1", () => {
    const text = "---\ntitle: Real Title\n---\n## Foo\nbar";
    const chunks = chunkMarkdown(text, META);
    expect(chunks[0].title).toBe("Real Title");
  });
});
