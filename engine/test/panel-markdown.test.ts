// engine/test/panel-markdown.test.ts — TDD: escape-first safe markdown renderer.
// Escape ALL HTML first, then apply a minimal formatting subset on the
// already-escaped text — no raw model text ever reaches HTML unescaped.
import { describe, it, expect } from "vitest";
import { renderMarkdownSafe } from "../src/kernel/panel/markdown.js";

describe("renderMarkdownSafe", () => {
  it("escapes raw HTML before any formatting", () => {
    expect(renderMarkdownSafe("<img src=x onerror=alert(1)>")).not.toContain("<img");
    expect(renderMarkdownSafe("<script>x</script>")).toContain("&lt;script&gt;");
  });

  it("**bold** -> <strong>", () => {
    expect(renderMarkdownSafe("**hi**")).toContain("<strong>hi</strong>");
  });

  it("*italic* -> <em>", () => {
    expect(renderMarkdownSafe("*hi*")).toContain("<em>hi</em>");
  });

  it("fenced code survives escaped in <pre><code>", () => {
    const out = renderMarkdownSafe("```\n<b>x</b>\n```");
    expect(out).toContain("<pre><code>");
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(out).not.toContain("<b>x</b>");
  });

  it("inline `code` -> <code>", () => {
    expect(renderMarkdownSafe("run `ls -la` now")).toContain("<code>ls -la</code>");
  });

  it("# heading -> <h1>", () => {
    expect(renderMarkdownSafe("# Title")).toContain("<h1>Title</h1>");
  });

  it("javascript: link is NOT an anchor", () => {
    expect(renderMarkdownSafe("[x](javascript:alert(1))")).not.toContain("<a ");
  });

  it("https link -> anchor with rel=noopener target=_blank", () => {
    const out = renderMarkdownSafe("[click here](https://example.com)");
    expect(out).toContain('<a href="https://example.com"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain(">click here</a>");
  });

  it("link with whitespace in the URL is NOT an anchor (renders as inert text)", () => {
    const out = renderMarkdownSafe("[a](https://x.com foo)");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain('href="https://x.com foo"');
  });

  it("- list -> <ul><li>", () => {
    const out = renderMarkdownSafe("- a\n- b");
    expect(out).toContain("<ul>");
    expect(out).toContain("<li>a</li>");
    expect(out).toContain("<li>b</li>");
  });

  it("1. list -> <ol><li>", () => {
    const out = renderMarkdownSafe("1. a\n2. b");
    expect(out).toContain("<ol>");
    expect(out).toContain("<li>a</li>");
  });

  it("plain paragraph text is untouched aside from escaping", () => {
    expect(renderMarkdownSafe("hello world")).toContain("<p>hello world</p>");
  });
});
