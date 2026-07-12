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

// The operational surface is hand-written prose, so it silently goes stale as
// the system grows. These pin the capabilities Janus actually has after S1-S7
// — if he cannot describe them he cannot offer them to the operator, and (in
// the control-plane case) he would hunt for his own ledger in a directory that
// no longer has one. Every assertion below targets a fact NOT already supplied
// by the tool catalog, so none of them is tautological.
describe("buildSystemPrompt — capability awareness (S1-S7 upgrades)", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-caps-"));
    initData(dir);
  });

  it("locates the control plane in the vault, NOT under the data root", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW);
    // Post-S3 the killswitch/budget/ledger/credentials live OUTSIDE every
    // agent-writable root. Telling Janus they sit under his data root is a lie
    // that sends him looking for his own ledger where there is none.
    expect(p).toContain("~/.janus/control");
    expect(p).not.toMatch(/^- control\/ —/m);
  });

  it("describes its hands — the sandboxed agent runtime", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW).toLowerCase();
    expect(p).toContain("bash");
    expect(p).toContain("sandbox");
    expect(p).toContain("subagent");
  });

  it("describes its proactivity — observe and anticipate", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW).toLowerCase();
    expect(p).toContain("observe");
    expect(p).toContain("anticipate");
  });

  it("knows it can verify itself", () => {
    const p = buildSystemPrompt(dir, "business", "hi", NOW).toLowerCase();
    expect(p).toContain("janus verify");
  });
});
