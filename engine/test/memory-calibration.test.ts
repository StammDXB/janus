// engine/test/memory-calibration.test.ts
import { describe, it, expect } from "vitest";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import {
  loadCalibrationFixture,
  agrees,
  runScorerCalibration,
} from "../src/kernel/memory/calibration.js";

describe("scorer calibration fixture", () => {
  it("loads at least 20 items, each with a non-empty body and a valid band", () => {
    const items = loadCalibrationFixture();
    expect(items.length).toBeGreaterThanOrEqual(20);
    for (const item of items) {
      expect(item.body.trim().length).toBeGreaterThan(0);
      expect(["low", "high"]).toContain(item.band);
    }
  });

  it("has at least 8 items in each band", () => {
    const items = loadCalibrationFixture();
    const lowCount = items.filter((i) => i.band === "low").length;
    const highCount = items.filter((i) => i.band === "high").length;
    expect(lowCount).toBeGreaterThanOrEqual(8);
    expect(highCount).toBeGreaterThanOrEqual(8);
  });
});

describe("agrees", () => {
  it("low band agrees with scores <= 4", () => {
    expect(agrees(3, "low")).toBe(true);
    expect(agrees(4, "low")).toBe(true);
  });
  it("low band disagrees with scores > 4", () => {
    expect(agrees(5, "low")).toBe(false);
  });
  it("high band agrees with scores >= 7", () => {
    expect(agrees(7, "high")).toBe(true);
  });
  it("high band disagrees with scores < 7", () => {
    expect(agrees(6, "high")).toBe(false);
  });
});

describe("runScorerCalibration", () => {
  it("computes agreement ratio and lists misses for a stub scorer", async () => {
    const items = loadCalibrationFixture();
    const result = await runScorerCalibration(new StubScorer(9), items);
    const highCount = items.filter((i) => i.band === "high").length;
    expect(result.agreement).toBeCloseTo(highCount / items.length);
    const lowBodies = items.filter((i) => i.band === "low").map((i) => i.body);
    expect(result.misses.sort()).toEqual(lowBodies.sort());
  });
});
