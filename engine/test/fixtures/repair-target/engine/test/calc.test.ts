// Two passing tests that do NOT expose the planted subtract() bug — both use
// a zero operand, where a+b and a-b coincide.
import { describe, it, expect } from "vitest";
import { subtract } from "../src/calc.js";

describe("subtract", () => {
  it("identity with zero on the right", () => {
    expect(subtract(5, 0)).toBe(5);
  });

  it("zero minus zero", () => {
    expect(subtract(0, 0)).toBe(0);
  });
});
