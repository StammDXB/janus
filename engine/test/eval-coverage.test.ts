import { describe, it, expect } from "vitest";
import { gradeAgainstBaseline } from "../src/kernel/eval/runner.js";
import type { EvalResult } from "../src/kernel/eval/types.js";

const r = (id: string, score: number, pass = true): EvalResult => ({
  id, dimension: "capability", tier: "deterministic", score, pass, detail: "",
});

describe("coverage analysis", () => {
  it("lists ungated case ids (ran but no baseline entry) and computes the coverage ratio", () => {
    const v = gradeAgainstBaseline([r("a", 1), r("b", 1), r("c", 1)], { a: 1 });
    expect(v.ungatedCaseIds.sort()).toEqual(["b", "c"]);
    expect(v.coverageRatio).toBeCloseTo(1 / 3, 5);
  });

  it("reports full coverage when every case has a baseline", () => {
    const v = gradeAgainstBaseline([r("a", 1), r("b", 1)], { a: 1, b: 1 });
    expect(v.ungatedCaseIds).toEqual([]);
    expect(v.coverageRatio).toBe(1);
  });

  it("treats an empty run as fully covered (ratio 1, no ungated ids)", () => {
    const v = gradeAgainstBaseline([], {});
    expect(v.ungatedCaseIds).toEqual([]);
    expect(v.coverageRatio).toBe(1);
  });
});
