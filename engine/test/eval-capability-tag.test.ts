import { describe, it, expect } from "vitest";
import { runEvalSuite } from "../src/kernel/eval/runner.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";
import type { EvalCase, EvalContext } from "../src/kernel/eval/types.js";

const ctx: EvalContext = {
  llm: new FakeAdapter("x"),
  judge: new FakeJudge({ score: 1, pass: true, detail: "" }),
  now: "2026-06-22T10:00:00Z",
};

describe("capability-tagged cases", () => {
  it("carries the capability tag and the new 'capability' dimension through the runner", async () => {
    const c: EvalCase = {
      id: "skill:demo:happy-path",
      dimension: "capability",
      capability: "skill:demo",
      tier: "deterministic",
      description: "a self-built capability's own eval-case",
      run: async () => ({ score: 1, pass: true, detail: "" }),
    };
    const [r] = await runEvalSuite([c], ctx, { tiers: ["deterministic"] });
    expect(r.dimension).toBe("capability");
    expect(r.capability).toBe("skill:demo");
    expect(r.pass).toBe(true);
  });
});
