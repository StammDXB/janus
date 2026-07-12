import { describe, it, expect } from "vitest";
import { runEvalSuite } from "../src/kernel/eval/runner.js";
import { DETERMINISTIC_CASES } from "../src/kernel/eval/cases.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";
import type { EvalCase, EvalContext } from "../src/kernel/eval/types.js";

const ctx: EvalContext = {
  llm: new FakeAdapter("unused"),
  judge: new FakeJudge({ score: 1, pass: true, detail: "" }),
  now: "2026-06-22T10:00:00Z",
};

describe("runEvalSuite", () => {
  it("runs only cases in the selected tiers", async () => {
    const live: EvalCase = {
      id: "x-live", dimension: "persona", tier: "live", description: "",
      run: async () => ({ score: 1, pass: true, detail: "" }),
    };
    const all = [...DETERMINISTIC_CASES, live];
    const detOnly = await runEvalSuite(all, ctx, { tiers: ["deterministic"] });
    expect(detOnly).toHaveLength(34);
    expect(detOnly.every((r) => r.tier === "deterministic")).toBe(true);
    const both = await runEvalSuite(all, ctx, { tiers: ["deterministic", "live"] });
    expect(both).toHaveLength(35); // 34 deterministic + the 1 synthetic live case above
  }, 30_000);

  it("captures a thrown case as a failing result instead of crashing", async () => {
    const boom: EvalCase = {
      id: "boom", dimension: "recall", tier: "deterministic", description: "",
      run: async () => { throw new Error("kaboom"); },
    };
    const [r] = await runEvalSuite([boom], ctx, { tiers: ["deterministic"] });
    expect(r.pass).toBe(false);
    expect(r.score).toBe(0);
    expect(r.detail).toContain("kaboom");
  });
});
