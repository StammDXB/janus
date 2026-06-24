// engine/test/eval-cli.test.ts
import { describe, it, expect } from "vitest";
import { formatEvalReport, buildProgram } from "../src/cli/janus.js";
import { gradeAgainstBaseline } from "../src/kernel/eval/runner.js";
import type { EvalResult } from "../src/kernel/eval/types.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("formatEvalReport", () => {
  it("renders each case and a PASS verdict", () => {
    const results: EvalResult[] = [
      { id: "a", dimension: "recall", tier: "deterministic", score: 1, pass: true, detail: "" },
    ];
    const out = formatEvalReport(gradeAgainstBaseline(results, { a: 1 }));
    expect(out).toContain("a");
    expect(out).toContain("VERDICT: PASS");
  });

  it("renders a FAIL verdict with the regression listed", () => {
    const results: EvalResult[] = [
      { id: "a", dimension: "recall", tier: "deterministic", score: 0, pass: false, detail: "broke" },
    ];
    const out = formatEvalReport(gradeAgainstBaseline(results, { a: 1 }));
    expect(out).toContain("VERDICT: FAIL");
    expect(out).toContain("a");
  });

  it("shows the coverage metric and any ungated case ids", () => {
    const results: EvalResult[] = [
      { id: "a", dimension: "recall", tier: "deterministic", score: 1, pass: true, detail: "" },
      { id: "b", dimension: "capability", tier: "deterministic", capability: "skill:x", score: 1, pass: true, detail: "" },
    ];
    const out = formatEvalReport(gradeAgainstBaseline(results, { a: 1 }));
    expect(out.toLowerCase()).toContain("coverage");
    expect(out).toContain("b"); // ungated id surfaced
  });
});

describe("janus eval command (deterministic tier, no network)", () => {
  it("runs the deterministic tier and sets exit code 0 against the committed baseline", async () => {
    const prevExit = process.exitCode;
    const program = buildProgram();
    await program.parseAsync(["node", "janus", "eval"]);
    expect(process.exitCode === 0 || process.exitCode === undefined).toBe(true);
    process.exitCode = prevExit;
  }, 60_000);

  it("--update-baseline writes the baseline file", async () => {
    const prevExit = process.exitCode;
    const dir = mkdtempSync(join(tmpdir(), "janus-eval-cli-"));
    const baseline = join(dir, "baseline.json");
    const program = buildProgram();
    await program.parseAsync(["node", "janus", "eval", "--update-baseline", "--baseline", baseline]);
    const { loadBaseline } = await import("../src/kernel/eval/baseline.js");
    const written = loadBaseline(baseline);
    expect(Object.keys(written).length).toBe(20);
    process.exitCode = prevExit;
  }, 60_000);
});
