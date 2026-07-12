// engine/test/eval-cases.test.ts
// T9 (S6 proactivity): ratchet floors for the observe secret-floor and the
// anticipate quiet-day silence behavior. Additive only — no existing case or
// baseline key is touched.
import { describe, it, expect } from "vitest";
import { DETERMINISTIC_CASES, buildCases } from "../src/kernel/eval/cases.js";

describe("S6 proactivity eval cases", () => {
  it("registers the two new observe/anticipate ratchet cases", () => {
    const ids = buildCases().map((c) => c.id);
    expect(ids).toContain("observe-secret-title-never-lands");
    expect(ids).toContain("anticipate-quiet-day-stays-silent");
  });

  it("both new cases pass against a fresh fixture", async () => {
    const ctx = {
      llm: { complete: async () => ({ text: "[]", model: "fake" }) },
      judge: { grade: async () => ({ score: 1, pass: true, detail: "" }) },
      now: "2026-07-12T10:00:00Z",
    };
    for (const id of ["observe-secret-title-never-lands", "anticipate-quiet-day-stays-silent"]) {
      const c = DETERMINISTIC_CASES.find((x) => x.id === id)!;
      expect(c, `case ${id} not found`).toBeDefined();
      const r = await c.run(ctx as any);
      expect(r.pass, `${id}: ${r.detail}`).toBe(true);
    }
  }, 30_000);
});
