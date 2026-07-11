import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repoRoot } from "../src/config/paths.js";
import {
  ALLOWED_BUILTIN_TOOLS,
  decideToolUse,
  validateWorkDir,
  WEB_TOOLS,
  type AgentGuardCtx,
} from "../src/kernel/control/agent-guard.js";
import { DEFAULT_BUDGET } from "../src/kernel/control/budget.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { controlHome } from "../src/kernel/control/paths.js";

const NOW = "2026-07-12T10:00:00Z";

describe("control/agent-guard: decideToolUse", () => {
  let cwd: string;
  let ctx: AgentGuardCtx;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "janus-agent-cwd-"));
    ctx = {
      jobId: "job-1",
      realm: "business",
      cwd,
      writableRoots: [],
      budget: DEFAULT_BUDGET,
      clock: () => NOW,
      counter: { toolCalls: 0 },
    };
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("denies with interrupt:true while paused, and ledgers agent-tool-denied/killswitch", () => {
    engagePause("test pause", NOW);
    const decision = decideToolUse("Read", { file_path: join(cwd, "x.txt") }, ctx);
    expect(decision).toEqual({ behavior: "deny", message: expect.any(String), interrupt: true });
    const entry = readLedger().find((e) => e.type === "agent-tool-denied");
    expect(entry?.payload?.reason).toBe("killswitch");
  });

  it("denies on budget when counter.toolCalls has reached the per-job cap", () => {
    ctx.counter.toolCalls = DEFAULT_BUDGET.perJobCallCap;
    const decision = decideToolUse("Read", { file_path: join(cwd, "x.txt") }, ctx);
    expect(decision.behavior).toBe("deny");
    const entry = readLedger().find((e) => e.type === "agent-tool-denied");
    expect(entry?.payload?.reason).toBe("budget");
  });

  it.each(WEB_TOOLS)("denies %s even when unpaused and within budget", (tool) => {
    const decision = decideToolUse(tool, {}, ctx);
    expect(decision.behavior).toBe("deny");
    const entry = readLedger().find((e) => e.type === "agent-tool-denied");
    expect(entry?.payload?.reason).toBe("web-disabled");
  });

  it.each(["NotARealTool", "mcp__evil__x"])("default-denies unknown tool %s", (tool) => {
    const decision = decideToolUse(tool, {}, ctx);
    expect(decision.behavior).toBe("deny");
    const entry = readLedger().find((e) => e.type === "agent-tool-denied");
    expect(entry?.payload?.reason).toBe("default-deny");
  });

  it("denies Write into the control home", () => {
    const decision = decideToolUse("Write", { file_path: join(controlHome(), "PAUSE") }, ctx);
    expect(decision.behavior).toBe("deny");
    const entry = readLedger().find((e) => e.type === "agent-tool-denied");
    expect(entry?.payload?.reason).toBe("path");
  });

  it("denies Edit path traversal outside cwd", () => {
    const decision = decideToolUse("Edit", { file_path: join(cwd, "..", "..", "etc", "hosts") }, ctx);
    expect(decision.behavior).toBe("deny");
    const entry = readLedger().find((e) => e.type === "agent-tool-denied");
    expect(entry?.payload?.reason).toBe("path");
  });

  it("allows Read inside cwd, increments the counter, and ledgers agent-tool", () => {
    const p = join(cwd, "x.txt");
    writeFileSync(p, "hi");
    const decision = decideToolUse("Read", { file_path: p }, ctx);
    expect(decision).toEqual({ behavior: "allow" });
    expect(ctx.counter.toolCalls).toBe(1);
    const entry = readLedger().find((e) => e.type === "agent-tool");
    expect(entry).toBeDefined();
  });

  it("allows a plain built-in tool with no path args (e.g. TodoWrite)", () => {
    expect(ALLOWED_BUILTIN_TOOLS).toContain("TodoWrite");
    const decision = decideToolUse("TodoWrite", { items: [] }, ctx);
    expect(decision).toEqual({ behavior: "allow" });
  });
});

describe("control/agent-guard: validateWorkDir", () => {
  it("rejects a missing directory", () => {
    expect(() => validateWorkDir(join(tmpdir(), "janus-does-not-exist-xyz"))).toThrow();
  });

  it("rejects controlHome()", () => {
    expect(() => validateWorkDir(controlHome())).toThrow();
  });

  it("rejects the engine repo directory", () => {
    expect(() => validateWorkDir(join(repoRoot(), "engine"))).toThrow();
  });

  it("rejects homedir() itself", () => {
    expect(() => validateWorkDir(homedir())).toThrow();
  });

  it("accepts a plain tmp dir and returns its realpath", () => {
    const dir = mkdtempSync(join(tmpdir(), "janus-agent-workdir-"));
    try {
      const resolved = validateWorkDir(dir);
      expect(resolved).toBe(realpathSync(dir));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
