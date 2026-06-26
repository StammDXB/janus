// engine/test/prompt-awareness.test.ts
// P1: Janus's system prompt must describe its own operational surface (panel,
// self-build, file map) and enforce a plain-text concise reply style.
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";

const NOW = "2026-06-23T12:00:00Z";

describe("buildSystemPrompt — operational self-awareness", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-awareness-"));
    initData(dir);
  });

  it("describes the control panel and its operator actions", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW).toLowerCase();
    expect(p).toContain("control panel");
    expect(p).toContain("pause");
    expect(p).toContain("reflect");
  });

  it("describes the gated self-build flow", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW).toLowerCase();
    expect(p).toContain("self-build");
  });

  it("includes a file map so it knows where it lives", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW);
    expect(p).toContain("constitution/");
    expect(p).toContain("memory/");
    expect(p).toContain("skills/");
  });

  it("forbids HTML/markup and demands plain-text concise replies", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW).toLowerCase();
    expect(p).toContain("plain text");
    expect(p).toContain("no html");
  });
});
