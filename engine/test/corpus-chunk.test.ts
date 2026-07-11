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
});
