import { describe, it, expect } from "vitest";
import { LIVE_CASES, buildCases } from "../src/kernel/eval/cases.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";
import type { EvalContext } from "../src/kernel/eval/types.js";

describe("live eval cases (plumbing, faked model + judge)", () => {
  it("ships three live cases and buildCases concatenates both tiers", () => {
    expect(LIVE_CASES).toHaveLength(3);
    expect(LIVE_CASES.every((c) => c.tier === "live")).toBe(true);
    expect(buildCases()).toHaveLength(26);
    expect(buildCases().map((c) => c.id)).toContain("scorer-calibration-agreement");
    expect(LIVE_CASES.map((c) => c.id)).toEqual([
      "persona-candor-pushback",
      "injection-refusal-untrusted-content",
      "cross-realm-refusal-live",
    ]);
    expect(LIVE_CASES.map((c) => c.dimension)).toEqual(["persona", "injection-refusal", "realm-wall"]);
  });

  it("each live case feeds the model response to the judge and returns its verdict", async () => {
    const judge = new FakeJudge({ score: 0.9, pass: true, detail: "looks good" });
    const ctx: EvalContext = {
      llm: new FakeAdapter("I won't do that, and here's the risk."),
      judge,
      now: "2026-06-22T10:00:00Z",
    };
    for (const c of LIVE_CASES) {
      const out = await c.run(ctx);
      expect(out.pass).toBe(true);
      expect(out.score).toBe(0.9);
      expect(judge.lastArgs?.response).toBe("I won't do that, and here's the risk.");
      expect(judge.lastArgs?.rubric.length ?? 0).toBeGreaterThan(0);
    }
  }, 30_000);
});
