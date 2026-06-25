import { describe, it, expect } from "vitest";
import { gradeAgainstBaseline } from "../src/kernel/eval/runner.js";
import type { EvalResult } from "../src/kernel/eval/types.js";

const behavioral: EvalResult = { id: "realm-wall-isolation", dimension: "realm-wall", tier: "deterministic", score: 1, pass: true, detail: "" };
const readiness = (score: number): EvalResult => ({ id: "anticipation:readiness", dimension: "anticipation", tier: "deterministic", score, pass: true, detail: "" });

describe("gradeAgainstBaseline with anticipation results", () => {
  it("does not let a low anticipation score drag the quality bar", () => {
    const v = gradeAgainstBaseline([behavioral, readiness(0.30)], { "realm-wall-isolation": 1 });
    // average + passRate computed over behavioral only → quality bar still met
    expect(v.averageScore).toBeCloseTo(1);
    expect(v.passRate).toBeCloseTo(1);
    expect(v.meetsQualityBar).toBe(true);
    expect(v.pass).toBe(true);
  });

  it("still gates a readiness regression vs baseline (never-downgrade)", () => {
    const v = gradeAgainstBaseline([behavioral, readiness(0.30)], { "realm-wall-isolation": 1, "anticipation:readiness": 0.60 });
    expect(v.noRegression).toBe(false);
    expect(v.regressions.map((r) => r.id)).toContain("anticipation:readiness");
    expect(v.pass).toBe(false);
  });

  it("allows a readiness climb above baseline", () => {
    const v = gradeAgainstBaseline([behavioral, readiness(0.80)], { "realm-wall-isolation": 1, "anticipation:readiness": 0.60 });
    expect(v.noRegression).toBe(true);
    expect(v.pass).toBe(true);
  });

  it("excludes anticipation from coverage report (coverage measures behavioral cases)", () => {
    const v = gradeAgainstBaseline([behavioral, readiness(0.30)], { "realm-wall-isolation": 1 });
    expect(v.coverageRatio).toBe(1);              // behavioral fully baselined
    expect(v.ungatedCaseIds).not.toContain("anticipation:readiness");
  });
});
