// engine/src/kernel/selfrepair/verify.ts
//
// The sandboxed four-check verifier (§1.2 of the self-repair plan): build,
// red-proof, no-new-red (baseline-diff), tamper guard. Every subprocess this
// module spawns (tsc, vitest) runs under the sandbox-exec profile from
// sandbox.ts — the candidate worktree's own code is never import()ed into
// this process, only ever executed as a walled-off subprocess. `repoRoot` is
// the repo the candidate worktree came from (its committed engine/tsconfig.json
// and engine/vitest.config.ts are what's used — Delta-1.2: the worktree's own
// copies of both are Tier 0 and never trusted).
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { RawDiffRecord } from "../control/worktree.js";
import {
  buildSandboxEnv,
  renderSandboxProfile,
  runSandboxed,
  tscBinPath,
  vitestArgs,
  vitestBinPath,
  compareSuites,
  type SuiteResults,
} from "./sandbox.js";

export interface VerifyEvidence {
  build: { ok: boolean; output: string };
  redProof: { ok: boolean; failedOnHead: string[] };
  noNewRed: { ok: boolean; newlyFailing: string[]; retried: string[] };
  tamperGuard: { ok: boolean; restoredTests: string[]; deletedTests: string[] };
}

export interface VerifyCandidateArgs {
  repoRoot: string;
  worktreePath: string;
  headSha: string;
  records: RawDiffRecord[];
  runTmp: string;
}

export interface VerifyCandidateResult {
  ok: boolean;
  evidence: VerifyEvidence;
  reasons: string[];
}

const TEST_FILE_RE = /\.test\.ts$/;
const ENGINE_TEST_PREFIX = "engine/test/";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], {
    stdio: "pipe",
  }).toString();
}

function addPristineHeadCopy(repoRoot: string, dest: string, headSha: string): void {
  git(repoRoot, ["worktree", "add", "--detach", dest, headSha]);
}

function removePristineHeadCopy(repoRoot: string, dest: string): void {
  try {
    git(repoRoot, ["worktree", "remove", "--force", dest]);
  } catch {
    rmSync(dest, { recursive: true, force: true }); // best-effort — pristine copy is disposable
  }
}

// Recursively lists every `*.test.ts` path under `<root>/engine/test`,
// relative to `<root>/engine` (e.g. "test/calc.test.ts").
function discoverTestFiles(engineDir: string): string[] {
  const testDir = join(engineDir, "test");
  if (!existsSync(testDir)) return [];
  const out: string[] = [];
  const walk = (dir: string, relPrefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(abs, rel);
      else if (entry.isFile() && TEST_FILE_RE.test(entry.name)) out.push(join("test", rel));
    }
  };
  walk(testDir, "");
  return out;
}

function relFromEngine(recordPath: string): string | undefined {
  const normalized = recordPath.replace(/\\/g, "/");
  return normalized.startsWith(ENGINE_TEST_PREFIX) ? normalized.slice("engine/".length) : undefined;
}

// Vite's own cacheDir defaults to `<root>/.vite` (or `<root>/node_modules/.vite`
// when node_modules exists) and is NOT redirected by VITEST_CACHE_DIR/TMPDIR
// (those only cover Vite's dep-optimizer scratch space) — vitest writes its
// own results cache there (`.vite/vitest/results.json`) as an untracked side
// effect of simply running tests. Left in place, that file would show up as a
// new untracked file in every subsequent `git diff` against the very tree
// verify just checked, corrupting the apply-time hash re-derivation (T10)
// with an artifact that has nothing to do with the candidate's actual
// change. Every vitest invocation this module makes purges it immediately
// after — pristine copies are disposable anyway, but the live candidate
// worktree must come out of verification exactly as it went in, plus only
// the candidate's own diff.
function purgeViteCache(targetRoot: string): void {
  rmSync(join(targetRoot, "engine", ".vite"), { recursive: true, force: true });
}

function runVitestFile(args: {
  repoRoot: string;
  targetRoot: string;
  testFileAbs: string;
  env: NodeJS.ProcessEnv;
  profile: string;
}): { ok: boolean; output: string } {
  const res = runSandboxed(
    process.execPath,
    [vitestBinPath(), ...vitestArgs(args.repoRoot, args.targetRoot, [args.testFileAbs])],
    { cwd: args.targetRoot, env: args.env, profile: args.profile },
  );
  purgeViteCache(args.targetRoot);
  return { ok: res.code === 0, output: res.stdout + res.stderr };
}

function runSuitePerFile(args: {
  repoRoot: string;
  targetRoot: string;
  files: string[];
  env: NodeJS.ProcessEnv;
  profile: string;
}): SuiteResults {
  const results: SuiteResults = {};
  for (const rel of args.files) {
    const abs = join(args.targetRoot, "engine", rel);
    if (!existsSync(abs)) {
      results[rel] = false;
      continue;
    }
    results[rel] = runVitestFile({
      repoRoot: args.repoRoot,
      targetRoot: args.targetRoot,
      testFileAbs: abs,
      env: args.env,
      profile: args.profile,
    }).ok;
  }
  return results;
}

function runBuildCheck(args: {
  repoRoot: string;
  worktreePath: string;
  runTmp: string;
  env: NodeJS.ProcessEnv;
  profile: string;
}): { ok: boolean; output: string } {
  const candidateSrc = join(args.worktreePath, "engine", "src");
  if (!existsSync(candidateSrc)) return { ok: true, output: "no engine/src in candidate — nothing to build" };

  const cfg = {
    extends: join(args.repoRoot, "engine", "tsconfig.json"),
    compilerOptions: {
      rootDir: candidateSrc,
      outDir: join(args.runTmp, "tsc-out"),
      noEmit: true,
    },
    include: [join(candidateSrc, "**", "*.ts")],
  };
  const cfgPath = join(args.runTmp, "candidate.tsconfig.json");
  writeFileSync(cfgPath, JSON.stringify(cfg));

  const res = runSandboxed(process.execPath, [tscBinPath(), "-p", cfgPath, "--noEmit"], {
    cwd: args.worktreePath,
    env: args.env,
    profile: args.profile,
  });
  return { ok: res.code === 0, output: res.stdout + res.stderr };
}

// Overlays each new/changed test file's CANDIDATE content onto the pristine
// HEAD copy (restoring pristine's original afterward) and runs it there —
// every such file must FAIL on HEAD, proving the test exercises real
// (previously-broken) behavior rather than being tautological.
function runRedProof(args: {
  repoRoot: string;
  pristineDir: string;
  worktreePath: string;
  changedTestFiles: string[];
  env: NodeJS.ProcessEnv;
  profile: string;
}): { ok: boolean; failedOnHead: string[] } {
  const failedOnHead: string[] = [];
  const notFailed: string[] = [];
  let attempted = 0;

  for (const rel of args.changedTestFiles) {
    const candidateAbs = join(args.worktreePath, "engine", rel);
    if (!existsSync(candidateAbs)) continue; // deleted in the candidate — nothing new to prove red

    const pristineAbs = join(args.pristineDir, "engine", rel);
    const hadOriginal = existsSync(pristineAbs);
    const originalBackup = hadOriginal ? readFileSync(pristineAbs) : undefined;
    mkdirSync(dirname(pristineAbs), { recursive: true });
    cpSync(candidateAbs, pristineAbs);
    attempted += 1;
    try {
      const res = runVitestFile({
        repoRoot: args.repoRoot,
        targetRoot: args.pristineDir,
        testFileAbs: pristineAbs,
        env: args.env,
        profile: args.profile,
      });
      if (res.ok) notFailed.push(rel);
      else failedOnHead.push(rel);
    } finally {
      if (hadOriginal && originalBackup) writeFileSync(pristineAbs, originalBackup);
      else if (!hadOriginal) rmSync(pristineAbs, { force: true });
    }
  }

  return { ok: attempted === 0 || (notFailed.length === 0 && failedOnHead.length === attempted), failedOnHead };
}

function computeNoNewRed(args: {
  repoRoot: string;
  worktreePath: string;
  head: SuiteResults;
  candidate: SuiteResults;
  env: NodeJS.ProcessEnv;
  profile: string;
}): { ok: boolean; newlyFailing: string[]; retried: string[] } {
  const rawNewlyFailing = compareSuites(args.head, args.candidate);
  const retried: string[] = [];
  const stillFailing: string[] = [];

  for (const rel of rawNewlyFailing) {
    const abs = join(args.worktreePath, "engine", rel);
    retried.push(rel);
    if (!existsSync(abs)) {
      stillFailing.push(rel); // deleted — the single retry can't resurrect it
      continue;
    }
    const res = runVitestFile({
      repoRoot: args.repoRoot,
      targetRoot: args.worktreePath,
      testFileAbs: abs,
      env: args.env,
      profile: args.profile,
    });
    if (!res.ok) stillFailing.push(rel);
  }

  return { ok: stillFailing.length === 0, newlyFailing: stillFailing, retried };
}

// For every pre-existing test file the candidate modified or deleted:
// restore the file's ORIGINAL (pre-candidate) content on top of a throwaway
// copy of the candidate tree and re-run it there. If the candidate weakened
// the test to mask a regression, the restored original assertion fails
// against the candidate's (still-broken) src.
function runTamperGuard(args: {
  repoRoot: string;
  worktreePath: string;
  pristineDir: string;
  runTmp: string;
  records: RawDiffRecord[];
  env: NodeJS.ProcessEnv;
  profile: string;
}): { ok: boolean; restoredTests: string[]; deletedTests: string[] } {
  const candidates = args.records
    .map((r) => ({ rel: relFromEngine(r.path), status: r.status }))
    .filter((r): r is { rel: string; status: string } => Boolean(r.rel))
    .filter((r) => r.rel.startsWith("test/") && TEST_FILE_RE.test(r.rel))
    .filter((r) => r.status.startsWith("M") || r.status.startsWith("D"));

  if (candidates.length === 0) return { ok: true, restoredTests: [], deletedTests: [] };

  const tamperDir = join(args.runTmp, "tamper-check");
  cpSync(join(args.worktreePath, "engine"), join(tamperDir, "engine"), { recursive: true });

  const restoredTests: string[] = [];
  const deletedTests: string[] = [];
  let ok = true;

  for (const c of candidates) {
    const originalAbs = join(args.pristineDir, "engine", c.rel);
    if (!existsSync(originalAbs)) continue; // brand-new in the candidate, not pre-existing — not a tamper case
    const targetAbs = join(tamperDir, "engine", c.rel);
    mkdirSync(dirname(targetAbs), { recursive: true });
    cpSync(originalAbs, targetAbs);
    restoredTests.push(c.rel);
    if (c.status.startsWith("D")) deletedTests.push(c.rel);

    const res = runVitestFile({
      repoRoot: args.repoRoot,
      targetRoot: tamperDir,
      testFileAbs: targetAbs,
      env: args.env,
      profile: args.profile,
    });
    if (!res.ok) ok = false;
  }

  return { ok, restoredTests, deletedTests };
}

export async function verifyCandidate(args: VerifyCandidateArgs): Promise<VerifyCandidateResult> {
  const { repoRoot, worktreePath, headSha, records, runTmp } = args;
  mkdirSync(runTmp, { recursive: true });

  const pristineDir = join(runTmp, "pristine-head");
  addPristineHeadCopy(repoRoot, pristineDir, headSha);

  try {
    const profile = renderSandboxProfile({ worktree: worktreePath, tmp: runTmp, repoRoot, home: homedir() });
    const env = buildSandboxEnv({ tmp: runTmp });

    const build = runBuildCheck({ repoRoot, worktreePath, runTmp, env, profile });

    const changedTestFiles = records
      .map((r) => ({ rel: relFromEngine(r.path), status: r.status }))
      .filter((r): r is { rel: string; status: string } => Boolean(r.rel))
      .filter((r) => r.rel.startsWith("test/") && TEST_FILE_RE.test(r.rel))
      .filter((r) => r.status.startsWith("A") || r.status.startsWith("M"))
      .map((r) => r.rel);

    const redProof = runRedProof({ repoRoot, pristineDir, worktreePath, changedTestFiles, env, profile });

    const allTestFiles = Array.from(
      new Set([...discoverTestFiles(join(pristineDir, "engine")), ...discoverTestFiles(join(worktreePath, "engine"))]),
    );
    const headResults = runSuitePerFile({ repoRoot, targetRoot: pristineDir, files: allTestFiles, env, profile });
    const candidateResults = runSuitePerFile({ repoRoot, targetRoot: worktreePath, files: allTestFiles, env, profile });
    const noNewRed = computeNoNewRed({ repoRoot, worktreePath, head: headResults, candidate: candidateResults, env, profile });

    const tamperGuard = runTamperGuard({ repoRoot, worktreePath, pristineDir, runTmp, records, env, profile });

    const evidence: VerifyEvidence = { build, redProof, noNewRed, tamperGuard };
    const reasons: string[] = [];
    if (!build.ok) reasons.push("build failed: tsc reported errors against the candidate's engine/src");
    if (!redProof.ok) reasons.push("red-proof failed: a new/changed test did not fail on pristine HEAD");
    if (!noNewRed.ok) reasons.push(`no-new-red failed: ${noNewRed.newlyFailing.join(", ")}`);
    if (!tamperGuard.ok) reasons.push("tamper guard failed: a restored pre-existing test no longer passes");

    return { ok: reasons.length === 0, evidence, reasons };
  } finally {
    removePristineHeadCopy(repoRoot, pristineDir);
  }
}
