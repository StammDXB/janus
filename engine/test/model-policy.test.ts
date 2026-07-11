// janus/engine/test/model-policy.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadModelPolicy,
  seedModelPolicy,
  modelPolicyPath,
  DEFAULT_MODEL_POLICY,
  assertJudgeWorkerSeparation,
} from "../src/kernel/model/policy.js";

describe("model policy", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-policy-")); });

  it("loads defaults on a missing file", () => {
    const policy = loadModelPolicy(dataRoot);
    expect(policy.classes.score.model).toBe("claude-haiku-4-5");
    expect(policy.classes.audit.pinned).toBe(true);
  });

  it("seeds the policy file once, idempotently", () => {
    expect(seedModelPolicy(dataRoot)).toBe(true);
    expect(seedModelPolicy(dataRoot)).toBe(false);
    expect(existsSync(modelPolicyPath(dataRoot))).toBe(true);
  });

  it("merges a partial file over the defaults per-class", () => {
    mkdirSync(join(dataRoot, "control"), { recursive: true });
    writeFileSync(
      modelPolicyPath(dataRoot),
      JSON.stringify({ classes: { chat: { model: "x" } } })
    );
    const policy = loadModelPolicy(dataRoot);
    expect(policy.classes.chat.model).toBe("x");
    expect(policy.classes.score.model).toBe("claude-haiku-4-5");
  });

  it("throws when judge collapses onto chat or task's model", () => {
    const collapsed = {
      ...DEFAULT_MODEL_POLICY,
      classes: {
        ...DEFAULT_MODEL_POLICY.classes,
        judge: { model: "claude-sonnet-5" },
      },
    };
    expect(() => assertJudgeWorkerSeparation(collapsed)).toThrow();
    expect(() => assertJudgeWorkerSeparation(DEFAULT_MODEL_POLICY)).not.toThrow();
  });

  it("returns a fresh object every load (no shared mutable state)", () => {
    const first = loadModelPolicy(dataRoot);
    first.classes.score.model = "mutated";
    const second = loadModelPolicy(dataRoot);
    expect(second.classes.score.model).toBe("claude-haiku-4-5");
  });
});
