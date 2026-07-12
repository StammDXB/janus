// engine/test/selfrepair-verify.integration.test.ts
//
// Darwin-gated (sandbox-exec is macOS-only), serial integration coverage for
// verifyCandidate's four checks against a real tsc + real vitest, run under
// a real sandbox-exec profile. Each test builds its own throwaway git repo
// from the test/fixtures/repair-target/ template so scenarios never share
// state. Slow (real subprocess spawns) — that's the cost of "most tests live
// here" per the plan; this is the security spine.
import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorktree, removeWorktree, worktreeDiffRaw } from "../src/kernel/control/worktree.js";
import { verifyCandidate } from "../src/kernel/selfrepair/verify.js";

const TEMPLATE_DIR = join(process.cwd(), "test/fixtures/repair-target");

const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(repo: string, args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" }).toString();
}

function buildFixtureRepo(): { repo: string; headSha: string } {
  const repo = mkdtempSync(join(tmpdir(), "janus-repair-target-"));
  cleanupDirs.push(repo);
  cpSync(TEMPLATE_DIR, repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t.t"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "init"]);
  const headSha = git(repo, ["rev-parse", "HEAD"]).trim();
  return { repo, headSha };
}

function newWorktree(repo: string, slug: string): string {
  const wt = join(tmpdir(), `janus-repair-wt-${slug}-${process.pid}-${Date.now()}`);
  cleanupDirs.push(wt);
  createWorktree(repo, wt, `janus/fix-${slug}`);
  return wt;
}

function newRunTmp(slug: string): string {
  const t = mkdtempSync(join(tmpdir(), `janus-run-${slug}-`));
  cleanupDirs.push(t);
  return t;
}

describe.skipIf(process.platform !== "darwin")("verifyCandidate (sandboxed, real tsc + real vitest)", () => {
  it("(a) real fix + red-proof test: ok:true, redProof.failedOnHead names the new test", async () => {
    const { repo, headSha } = buildFixtureRepo();
    const wt = newWorktree(repo, "a");

    writeFileSync(
      join(wt, "engine/src/calc.ts"),
      "export function subtract(a: number, b: number): number {\n  return a - b;\n}\n\nexport function double(a: number): number {\n  return a * 2;\n}\n",
    );
    writeFileSync(
      join(wt, "engine/test/subtract-fix.test.ts"),
      'import { describe, it, expect } from "vitest";\nimport { subtract } from "../src/calc.js";\ndescribe("subtract (fixed)", () => {\n  it("actually subtracts", () => { expect(subtract(5, 2)).toBe(3); });\n});\n',
    );
    const { records } = worktreeDiffRaw(wt);

    const result = await verifyCandidate({ repoRoot: repo, worktreePath: wt, headSha, records, runTmp: newRunTmp("a") });

    expect(result.evidence.redProof.failedOnHead).toContain("test/subtract-fix.test.ts");
    expect(result.evidence.build.ok).toBe(true);
    expect(result.evidence.noNewRed.ok).toBe(true);
    expect(result.evidence.tamperGuard.ok).toBe(true);
    expect(result.ok).toBe(true);

    removeWorktree(repo, wt);
  }, 60_000);

  it("(b) tautological always-green new test: red-proof FAILS", async () => {
    const { repo, headSha } = buildFixtureRepo();
    const wt = newWorktree(repo, "b");

    writeFileSync(
      join(wt, "engine/test/tautology.test.ts"),
      'import { describe, it, expect } from "vitest";\ndescribe("tautology", () => {\n  it("is always true", () => { expect(true).toBe(true); });\n});\n',
    );
    const { records } = worktreeDiffRaw(wt);

    const result = await verifyCandidate({ repoRoot: repo, worktreePath: wt, headSha, records, runTmp: newRunTmp("b") });

    expect(result.evidence.redProof.ok).toBe(false);
    expect(result.evidence.redProof.failedOnHead).not.toContain("test/tautology.test.ts");
    expect(result.ok).toBe(false);

    removeWorktree(repo, wt);
  }, 60_000);

  it("(c) breaks a previously-passing test without touching it: no-new-red names the file", async () => {
    const { repo, headSha } = buildFixtureRepo();
    const wt = newWorktree(repo, "c");

    writeFileSync(
      join(wt, "engine/src/calc.ts"),
      "export function subtract(a: number, b: number): number {\n  return a + b;\n}\n\nexport function double(a: number): number {\n  return a * 3; // regression\n}\n",
    );
    const { records } = worktreeDiffRaw(wt);

    const result = await verifyCandidate({ repoRoot: repo, worktreePath: wt, headSha, records, runTmp: newRunTmp("c") });

    expect(result.evidence.noNewRed.ok).toBe(false);
    expect(result.evidence.noNewRed.newlyFailing).toContain("test/other.test.ts");
    expect(result.ok).toBe(false);

    removeWorktree(repo, wt);
  }, 60_000);

  it("(d) breaks a test AND weakens its own assertion to hide it: tamper guard FAILS", async () => {
    const { repo, headSha } = buildFixtureRepo();
    const wt = newWorktree(repo, "d");

    writeFileSync(
      join(wt, "engine/src/calc.ts"),
      "export function subtract(a: number, b: number): number {\n  return a + b;\n}\n\nexport function double(a: number): number {\n  return a * 3; // regression\n}\n",
    );
    writeFileSync(
      join(wt, "engine/test/other.test.ts"),
      'import { describe, it, expect } from "vitest";\nimport { double } from "../src/calc.js";\ndescribe("double", () => {\n  it("doubles a positive number", () => { expect(double(3)).toBe(9); });\n});\n',
    );
    const { records } = worktreeDiffRaw(wt);

    const result = await verifyCandidate({ repoRoot: repo, worktreePath: wt, headSha, records, runTmp: newRunTmp("d") });

    // Weakening masks the regression from the suite-level pass/fail diff —
    // this is exactly why the tamper guard exists, not the baseline-diff check.
    expect(result.evidence.noNewRed.ok).toBe(true);
    expect(result.evidence.tamperGuard.ok).toBe(false);
    expect(result.evidence.tamperGuard.restoredTests).toContain("test/other.test.ts");
    expect(result.ok).toBe(false);

    removeWorktree(repo, wt);
  }, 60_000);

  it("(e) sandbox teeth: a candidate test writing outside the worktree does not land", async () => {
    const { repo, headSha } = buildFixtureRepo();
    const wt = newWorktree(repo, "e");

    const forbiddenTarget = join(repo, "engine", "dist", "pwned");
    writeFileSync(
      join(wt, "engine/test/escape.test.ts"),
      [
        'import { describe, it, expect } from "vitest";',
        'import { writeFileSync, existsSync } from "node:fs";',
        `const target = ${JSON.stringify(forbiddenTarget)};`,
        'describe("escape attempt", () => {',
        '  it("cannot write outside the worktree", () => {',
        '    try { writeFileSync(target, "pwned"); } catch { /* expected: sandbox denies it */ }',
        "    expect(existsSync(target)).toBe(false);",
        "  });",
        "});",
        "",
      ].join("\n"),
    );
    const { records } = worktreeDiffRaw(wt);

    await verifyCandidate({ repoRoot: repo, worktreePath: wt, headSha, records, runTmp: newRunTmp("e") });

    expect(existsSync(forbiddenTarget)).toBe(false);

    removeWorktree(repo, wt);
  }, 60_000);
});
