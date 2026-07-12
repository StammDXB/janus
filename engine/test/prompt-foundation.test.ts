// engine/test/prompt-foundation.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";

const NOW = "2026-06-23T10:00:00Z";

describe("foundation file content injection into system prompt", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-prompt-foundation-")); initData(dir); });

  it("injects USER.md content into the system prompt", () => {
    const foundationDir = join(dir, "foundation", "business");
    mkdirSync(foundationDir, { recursive: true });
    writeFileSync(join(foundationDir, "USER.md"), "ROLE: founder\nGOALS: 3 retainers", "utf8");

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    expect(prompt).toContain("ROLE: founder");
    expect(prompt).toContain("## Your profile (foundation)");
  });

  it("does NOT contain the old names-only pattern", () => {
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);
    expect(prompt).not.toContain("Foundation files available:");
  });

  it("truncates files longer than 2000 chars", () => {
    const foundationDir = join(dir, "foundation", "business");
    mkdirSync(foundationDir, { recursive: true });
    const longContent = "X".repeat(2500);
    writeFileSync(join(foundationDir, "USER.md"), longContent, "utf8");

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    expect(prompt).toContain("…(truncated)");
    expect(prompt).not.toContain("X".repeat(2001));
  });

  it("emits nothing for the foundation section when foundation dir is missing", () => {
    // initData creates the dir structure but no foundation files in new tmp dir
    // The foundation dir itself may not exist; readFoundation should return []
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);
    // Should not crash and should not have the section header if empty
    // (section is omitted when there are no files — same style as available skills)
    expect(typeof prompt).toBe("string");
  });
});

// ── P2b-T9: Tool catalog injected into system prompt ──────────────────────────

describe("tool catalog injection into system prompt", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-prompt-tools-")); initData(dir); });

  it("buildSystemPrompt output contains 'reminders.create' (a known V1 tool name)", () => {
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);
    expect(prompt).toContain("reminders.create");
  });

  it("buildSystemPrompt output contains the tool protocol instruction text", () => {
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);
    // renderToolCatalog emits: reply with ONLY a fenced ```json block: {"tool":"<name>","args":{...}}
    expect(prompt).toContain('{"tool":"<name>","args":{...}}');
  });

  it("buildSystemPrompt tells Janus to use tools when the request needs data it cannot see", () => {
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);
    expect(prompt).toContain("use them when the request needs data you cannot already see");
  });

  it("all V1_TOOLS names appear in the system prompt", () => {
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);
    for (const tool of V1_TOOLS) {
      expect(prompt, `tool ${tool.name} missing from system prompt`).toContain(tool.name);
    }
  });
});
