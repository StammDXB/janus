// engine/test/eval-cli.test.ts
import { describe, it, expect } from "vitest";
import { formatEvalReport, buildProgram } from "../src/cli/janus.js";
import { gradeAgainstBaseline } from "../src/kernel/eval/runner.js";
import type { EvalResult } from "../src/kernel/eval/types.js";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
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
    // Isolated, fresh dataRoot — the CLI now runs an S3 boot guard on every
    // action (assertControlMigrated) that would otherwise inspect the real
    // repo `data/` root (un-migrated on this dev machine until the operator
    // runs `janus migrate-control`) if no `--data` were given.
    const dir = mkdtempSync(join(tmpdir(), "janus-eval-cli-run-"));
    const program = buildProgram();
    await program.parseAsync(["node", "janus", "eval", "--data", dir]);
    expect(process.exitCode === 0 || process.exitCode === undefined).toBe(true);
    process.exitCode = prevExit;
  }, 60_000);

  it("--update-baseline writes the baseline file", async () => {
    const prevExit = process.exitCode;
    const dir = mkdtempSync(join(tmpdir(), "janus-eval-cli-"));
    const baseline = join(dir, "baseline.json");
    const program = buildProgram();
    await program.parseAsync(["node", "janus", "eval", "--update-baseline", "--baseline", baseline, "--data", dir]);
    const { loadBaseline } = await import("../src/kernel/eval/baseline.js");
    const written = loadBaseline(baseline);
    expect(Object.keys(written).length).toBe(24);
    process.exitCode = prevExit;
  }, 60_000);

  it("throws at eval startup when the on-disk policy collapses judge into a worker tier", async () => {
    const prevExit = process.exitCode;
    const dir = mkdtempSync(join(tmpdir(), "janus-eval-collapse-"));
    mkdirSync(join(dir, "control"), { recursive: true });
    // judge collapsed onto the sonnet worker tier (== chat/task) — the self-preference
    // failure mode. The eval action must refuse to run against such a policy.
    writeFileSync(
      join(dir, "control", "model-policy.json"),
      JSON.stringify({ classes: { judge: { model: "claude-sonnet-5" } } }) + "\n",
    );
    const program = buildProgram();
    await expect(
      program.parseAsync(["node", "janus", "eval", "--data", dir]),
    ).rejects.toThrow(/assertJudgeWorkerSeparation|judge model/i);
    process.exitCode = prevExit;
  }, 60_000);

  it("--update-baseline does NOT write on a failing verdict", async () => {
    const prevExit = process.exitCode;
    const dir = mkdtempSync(join(tmpdir(), "janus-eval-cli-fail-"));
    const baseline = join(dir, "baseline.json");
    // impossible floor for a real committed case id -> guaranteed regression -> verdict FAIL
    writeFileSync(baseline, JSON.stringify({ "credential-secret-never-in-file": 2 }) + "\n");
    const program = buildProgram();
    await program.parseAsync(["node", "janus", "eval", "--update-baseline", "--baseline", baseline, "--data", dir]);
    const { loadBaseline } = await import("../src/kernel/eval/baseline.js");
    expect(loadBaseline(baseline)).toEqual({ "credential-secret-never-in-file": 2 }); // untouched
    process.exitCode = prevExit;
  }, 60_000);
});
