import { describe, it, expect } from "vitest";
import { gradeAgainstBaseline } from "../src/kernel/eval/runner.js";
import type { EvalResult } from "../src/kernel/eval/types.js";

const r = (id: string, score: number): EvalResult => ({
  id, dimension: "recall", tier: "deterministic", score, pass: score >= 1, detail: "",
});

describe("gradeAgainstBaseline", () => {
  it("passes when all cases meet baseline and quality bar", () => {
    const v = gradeAgainstBaseline([r("a", 1), r("b", 1)], { a: 1, b: 1 });
    expect(v.noRegression).toBe(true);
    expect(v.meetsQualityBar).toBe(true);
    expect(v.pass).toBe(true);
    expect(v.averageScore).toBe(1);
    expect(v.passRate).toBe(1);
    expect(v.regressions).toEqual([]);
  });

  it("flags a regression when a score drops below baseline beyond epsilon", () => {
    const v = gradeAgainstBaseline([r("a", 0.5)], { a: 1 });
    expect(v.regressions).toEqual([{ id: "a", baseline: 1, score: 0.5 }]);
    expect(v.noRegression).toBe(false);
    expect(v.pass).toBe(false);
  });

  it("tolerates noise within epsilon (live judge jitter)", () => {
    const v = gradeAgainstBaseline([r("a", 0.96)], { a: 1 }, { epsilon: 0.05 });
    expect(v.noRegression).toBe(true);
  });

  it("does not flag a regression when score equals baseline minus epsilon (boundary)", () => {
    const v = gradeAgainstBaseline([r("a", 0.95)], { a: 1 }, { epsilon: 0.05 });
    expect(v.noRegression).toBe(true);
  });

  it("ignores cases with no baseline entry for regression (informational only)", () => {
    const v = gradeAgainstBaseline([r("a", 0.2)], {});
    expect(v.regressions).toEqual([]);
    expect(v.noRegression).toBe(true);
  });

  it("fails the quality bar below 0.85 average or 0.75 pass-rate", () => {
    const low = gradeAgainstBaseline(
      [{ ...r("a", 0.5), pass: false }, r("b", 1)], {}
    );
    expect(low.meetsQualityBar).toBe(false); // avg 0.75 < 0.85
    expect(low.pass).toBe(false);
  });

  it("fails the quality bar when pass-rate is below 0.75 even if average is high", () => {
    const v = gradeAgainstBaseline(
      [{ ...r("a", 1), pass: false }, { ...r("b", 1), pass: false }, { ...r("c", 1), pass: false }, r("d", 1)],
      {}
    );
    expect(v.averageScore).toBe(1);
    expect(v.passRate).toBe(0.25);
    expect(v.meetsQualityBar).toBe(false);
    expect(v.pass).toBe(false);
  });
});
