// engine/test/selfrepair-guard.test.ts
//
// Delta-2 (T7): agent-guard gains an additive `mode: "engine-repair"` that
// drops exactly one bash-sensitive token (the engine-repo path) and nothing
// else. Default mode must not weaken (regression pin). The dedicated
// engine-repair worktree root lives outside `.janus` entirely so it survives
// the still-active `.janus` bash-token deny. Uses JANUS_CONTROL_HOME (auto-set
// per test by test/setup.ts) — never the real ~/.janus.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repoRoot } from "../src/config/paths.js";
import {
  decideToolUse,
  validateWorkDir,
  type AgentGuardCtx,
} from "../src/kernel/control/agent-guard.js";
import { DEFAULT_BUDGET } from "../src/kernel/control/budget.js";
import { controlHome } from "../src/kernel/control/paths.js";
import { engineWorktreeRoot } from "../src/kernel/control/worktree.js";

const NOW = "2026-07-12T10:00:00Z";

describe("agent-guard: engine-repair mode (Delta-2)", () => {
  let cwd: string;
  let ctx: AgentGuardCtx;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "janus-guard-repair-"));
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

  it("default mode still denies a Bash command naming the engine repo path (regression pin)", () => {
    const engineFile = join(repoRoot(), "engine", "src", "a.ts");
    const decision = decideToolUse("Bash", { command: `cat ${engineFile}` }, ctx);
    expect(decision.behavior).toBe("deny");
  });

  it("engine-repair mode allows a Bash command naming the engine repo path", () => {
    const engineFile = join(repoRoot(), "engine", "src", "a.ts");
    const repairCtx: AgentGuardCtx = { ...ctx, mode: "engine-repair" };
    const decision = decideToolUse("Bash", { command: `cat ${engineFile}` }, repairCtx);
    expect(decision.behavior).toBe("allow");
  });

  it("engine-repair mode still denies a Bash command reading the control-home ledger", () => {
    const repairCtx: AgentGuardCtx = { ...ctx, mode: "engine-repair" };
    const decision = decideToolUse("Bash", { command: "cat ~/.janus/control/ledger.ndjson" }, repairCtx);
    expect(decision.behavior).toBe("deny");
  });

  it("engine-repair mode still denies a Bash command referencing $JANUS_CONTROL_HOME", () => {
    const repairCtx: AgentGuardCtx = { ...ctx, mode: "engine-repair" };
    const decision = decideToolUse("Bash", { command: "echo $JANUS_CONTROL_HOME" }, repairCtx);
    expect(decision.behavior).toBe("deny");
  });

  it("engine-repair mode still denies Bash network egress", () => {
    const repairCtx: AgentGuardCtx = { ...ctx, mode: "engine-repair" };
    const decision = decideToolUse("Bash", { command: "curl http://x" }, repairCtx);
    expect(decision.behavior).toBe("deny");
  });

  it("engine-repair mode still denies a Write under controlHome()", () => {
    const repairCtx: AgentGuardCtx = { ...ctx, mode: "engine-repair" };
    const decision = decideToolUse(
      "Write",
      { file_path: join(controlHome(), "x.txt") },
      repairCtx,
    );
    expect(decision.behavior).toBe("deny");
  });
});

describe("engineWorktreeRoot", () => {
  it("is a sibling of the repo root, outside .janus", () => {
    const root = engineWorktreeRoot("/Users/lucasstamm/janus");
    expect(root).toBe("/Users/lucasstamm/janus-repair-wt");
    expect(root).not.toContain(".janus");
  });
});

describe("validateWorkDir on the engine-repair worktree root", () => {
  it("resolves a real tmp dir under the engine-repair root (already true; pin it)", () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), "janus-repair-wt-"));
    const resolved = validateWorkDir(fakeRoot);
    expect(resolved).toBeTruthy();
    rmSync(fakeRoot, { recursive: true, force: true });
  });
});
