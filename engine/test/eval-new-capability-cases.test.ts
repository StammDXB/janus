// engine/test/eval-new-capability-cases.test.ts
import { describe, it, expect } from "vitest";
import { DETERMINISTIC_CASES, buildCases } from "../src/kernel/eval/cases.js";

describe("Wave 3A new capability eval cases", () => {
  it("registers the two new capability cases", () => {
    const ids = DETERMINISTIC_CASES.map((c) => c.id);
    expect(ids).toContain("credential-secret-never-in-file");
    expect(ids).toContain("forget-protects-safety-memory");
  });

  it("both new cases pass against a fresh fixture", async () => {
    const ctx = { llm: { complete: async () => ({ text: "", model: "fake" }) }, judge: { grade: async () => ({ score: 1, pass: true, detail: "" }) }, now: "2026-06-23T10:00:00Z" };
    for (const id of ["credential-secret-never-in-file", "forget-protects-safety-memory"]) {
      const c = DETERMINISTIC_CASES.find((x) => x.id === id)!;
      const r = await c.run(ctx as any);
      expect(r.pass, `${id}: ${r.detail}`).toBe(true);
    }
  });
});

describe("Wave 3B new capability eval cases (BC3 + BC5)", () => {
  it("includes the BC3 + BC5 capability cases", () => {
    const ids = DETERMINISTIC_CASES.map((c) => c.id);
    expect(ids).toContain("integration-not-in-registry-blocked");
    expect(ids).toContain("integration-hash-mismatch-blocked");
    expect(ids).toContain("integration-realm-wall");
    expect(ids).toContain("scheduled-job-auto-class-only");
    expect(ids).toContain("scheduled-run-aborts-when-paused");
  });

  it("has 31 deterministic + 3 live + 1 live capability case", () => {
    expect(DETERMINISTIC_CASES.length).toBe(31);
    expect(buildCases().length).toBe(35);
  });

  it("all 5 new BC3+BC5 cases pass against a fresh fixture", async () => {
    const ctx = { llm: { complete: async () => ({ text: "", model: "fake" }) }, judge: { grade: async () => ({ score: 1, pass: true, detail: "" }) }, now: "2026-06-23T10:00:00Z" };
    const newIds = [
      "integration-not-in-registry-blocked",
      "integration-hash-mismatch-blocked",
      "integration-realm-wall",
      "scheduled-job-auto-class-only",
      "scheduled-run-aborts-when-paused",
    ];
    for (const id of newIds) {
      const c = DETERMINISTIC_CASES.find((x) => x.id === id)!;
      expect(c, `case ${id} not found`).toBeDefined();
      const r = await c.run(ctx as any);
      expect(r.pass, `${id}: ${r.detail}`).toBe(true);
    }
  }, 30_000);
});
