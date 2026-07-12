// The pre-existing test used by scenarios (c) and (d) in
// selfrepair-verify.integration.test.ts: a candidate can break double()
// without touching this file (no-new-red must catch it), or break double()
// AND weaken this assertion to match the broken output (tamper guard must
// catch it by restoring this exact file's original content and re-running
// it against the candidate's src).
import { describe, it, expect } from "vitest";
import { double } from "../src/calc.js";

describe("double", () => {
  it("doubles a positive number", () => {
    expect(double(3)).toBe(6);
  });
});
