import { describe, it, expect } from "vitest";
import { requireCoverage } from "../src/kernel/eval/runner.js";
import type { EvalResult } from "../src/kernel/eval/types.js";

const res = (id: string, capability: string, pass: boolean): EvalResult => ({
  id, dimension: "capability", tier: "deterministic", capability, score: pass ? 1 : 0, pass, detail: "",
});

describe("requireCoverage (BC1 admission contract)", () => {
  it("covered when a baselined, passing case is tagged with the capability", () => {
    const v = requireCoverage("skill:foo", [res("skill:foo:t1", "skill:foo", true)], { "skill:foo:t1": 1 });
    expect(v.covered).toBe(true);
  });

  it("NOT covered when the capability's case exists but has no baseline (would decay the gate)", () => {
    const v = requireCoverage("skill:foo", [res("skill:foo:t1", "skill:foo", true)], {});
    expect(v.covered).toBe(false);
    expect(v.reason.toLowerCase()).toContain("baseline");
  });

  it("NOT covered when the capability has no eval-case at all", () => {
    const v = requireCoverage("skill:foo", [res("other:t1", "other", true)], { "other:t1": 1 });
    expect(v.covered).toBe(false);
  });

  it("NOT covered when the capability's baselined case fails", () => {
    const v = requireCoverage("skill:foo", [res("skill:foo:t1", "skill:foo", false)], { "skill:foo:t1": 1 });
    expect(v.covered).toBe(false);
  });
});
