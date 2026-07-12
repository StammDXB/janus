// engine/src/cli/verify-command.ts
// S7 T7 — `janus verify`: the layered verification suite. Tiers 0-2 are free
// and run every time; --live adds tier-3 real-model drills (a deliberate
// before-milestone ritual, not a daily gate); --visual adds an advisory
// visual/taste entry that is reported but never flips the verdict.
//
// Tier 0 (typecheck + full deterministic suite) and tier 1 (CLI journeys,
// J1-J3) both run behind an injectable seam (VerifyCommandDeps) so the unit
// suite exercises the WIRING — the plan is built, the injected runner is
// invoked, the report is printed, the exit code reflects the results —
// without ever shelling out to a real tsc/vitest/CLI subprocess. The default,
// production implementations (below) do the real work when no deps are
// injected, which is every real invocation an operator makes.
//
// Tier 2 (DOM/Chrome audit) and tier 3 (live drills) are registered so their
// absence is visible, but this task ships no browser wiring and no drill
// registry yet — they are always reported SKIPPED, honestly, never
// fake-passed. A later task (T8) populates kernel/verify/drills.ts for tier 3.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "commander";
import { repoRoot } from "../config/paths.js";
import type { LLMPort } from "../kernel/model/port.js";
import { LIVE_DRILLS, runDrills, drillsToResults } from "../kernel/verify/drills.js";
import { buildVerifyPlan } from "../kernel/verify/plan.js";
import { renderVerifyReport, verifyExitCode, type VerifyResult } from "../kernel/verify/report.js";
import { initData } from "./init.js";
import {
  runJourneyJ1ColdStart,
  runJourneyJ2MemoryLoop,
  runJourneyJ3CorpusRankOrder,
  type CliRunner,
} from "../kernel/verify/journeys.js";

export interface VerifyCommandDeps {
  // Injectable seams — unit tests supply fakes; real invocations use the
  // defaults below (real tsc/vitest, real child_process CLI spawn).
  runTier0?: () => VerifyResult[];
  // Receives the throwaway control home tier-1 runs against; the real runner
  // threads it into JANUS_CONTROL_HOME so no CLI child touches the operator's
  // real control plane. Test fakes may ignore the argument.
  makeCliRunner?: (controlHome: string) => CliRunner;
  // The tier-3 drill port. Supplied by janus.ts (the GOVERNED port, so a live
  // drill's real calls are budgeted and ledgered like any other spend) rather
  // than imported here — verify-command is imported BY janus.ts, so reaching
  // back for buildGuardedPort would be a cycle.
  makeLlmPort?: (dataRoot: string) => LLMPort;
}

function execCapture(cmd: string, args: string[], opts: { cwd: string; env?: Record<string, string | undefined> }): { stdout: string; stderr: string; code: number } {
  try {
    const stdout = execFileSync(cmd, args, { cwd: opts.cwd, env: opts.env, encoding: "utf8" });
    return { stdout, stderr: "", code: 0 };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; status?: number | null };
    return { stdout: e.stdout ?? "", stderr: e.stderr ?? String(err), code: e.status ?? 1 };
  }
}

// Fork-bomb guard — STRUCTURAL, not advisory.
//
// runTier0Real shells out to the FULL vitest suite. Reached from inside a
// vitest process, that suite re-runs the very test file that invoked it, which
// shells out again, and so on until the machine dies. This is not hypothetical:
// a test stubbed `process.exit` to a no-op, which let commander fall through
// from `verify --help` straight into this action, and the recursion drove the
// machine to a load average of 211.
//
// A comment saying "don't do that" would not have stopped it. Vitest always
// sets VITEST in its workers, so refuse at the chokepoint instead: no
// arrangement of mocks, flags, or future callers can spawn a nested suite.
export class NestedSuiteError extends Error {}

export function assertNotInsideTestRun(): void {
  if (process.env.VITEST) {
    throw new NestedSuiteError(
      "janus verify: refusing to spawn a nested test suite from inside a test run — " +
      "it would re-enter the suite recursively. Tests must inject VerifyCommandDeps.runTier0.",
    );
  }
}

// Real tier-0 runner: tsc --noEmit, then the full vitest suite. Slow (the
// suite alone is ~100s) — this is the free-but-not-instant tier, meant to be
// run before commits/milestones, not on every keystroke.
export function runTier0Real(): VerifyResult[] {
  assertNotInsideTestRun();
  const engineDir = join(repoRoot(), "engine");
  const results: VerifyResult[] = [];

  const tsc = execCapture("npx", ["tsc", "--noEmit", "-p", "tsconfig.json"], { cwd: engineDir });
  results.push({
    id: "typecheck", tier: 0,
    result: tsc.code === 0 ? "PASS" : "FAIL",
    metric: tsc.code === 0 ? "0 errors" : (tsc.stdout + tsc.stderr).trim().slice(0, 2000),
  });

  const vitest = execCapture("npx", ["vitest", "run"], {
    cwd: engineDir,
    env: { ...process.env, NODE_OPTIONS: "--no-warnings=ExperimentalWarning" },
  });
  const m = vitest.stdout.match(/Tests\s+(\d+) passed/);
  results.push({
    id: "unit-suite", tier: 0,
    result: vitest.code === 0 ? "PASS" : "FAIL",
    metric: vitest.code === 0 ? (m ? `${m[1]} passing` : "passed") : (vitest.stdout + vitest.stderr).trim().slice(0, 2000),
  });

  return results;
}

// Real tier-1 CliRunner: spawns the actual `janus` CLI via tsx (same
// entrypoint `npm run janus` uses), against whatever --data root the journey
// passes. No dist build required.
//
// controlHome is REQUIRED and points at a throwaway directory: without it every
// spawned child resolves controlHome() to the operator's real ~/.janus/control,
// so `janus verify` would (a) FAIL if the operator has Janus paused, (b) bump
// the real daily spend counter and append real ledger rows on every run, and
// (c) let a concurrent panel/scheduler tick flip J3's "spend unchanged" check.
// Isolating JANUS_CONTROL_HOME makes tier-1 a pure, side-effect-free probe.
export function defaultCliRunner(controlHome: string): CliRunner {
  assertNotInsideTestRun();
  const engineDir = join(repoRoot(), "engine");
  return (args, env) => {
    const merged = {
      ...process.env,
      NODE_OPTIONS: "--no-warnings=ExperimentalWarning",
      JANUS_CONTROL_HOME: controlHome,
      ...env,
    };
    return execCapture("npx", ["tsx", "src/cli/janus.ts", ...args], { cwd: engineDir, env: merged });
  };
}

function makeJ3Fixture(): { vaultDir: string; query: string; expectFirstRelPath: string } {
  const vaultDir = mkdtempSync(join(tmpdir(), "janus-verify-j3-vault-"));
  writeFileSync(
    join(vaultDir, "relevant.md"),
    "# Onboarding\nonboarding onboarding onboarding checklist for new hires starting their first week.\n",
  );
  writeFileSync(
    join(vaultDir, "irrelevant.md"),
    "# Weather\nToday's weather forecast is sunny with a light breeze and clear skies.\n",
  );
  return { vaultDir, query: "onboarding checklist", expectFirstRelPath: "relevant.md" };
}

function toResult(outcome: { id: string; pass: boolean; detail: string }, tier: 0 | 1 | 2 | 3): VerifyResult {
  return { id: outcome.id, tier, result: outcome.pass ? "PASS" : "FAIL", metric: outcome.detail };
}

async function runTier1(makeCliRunner: (controlHome: string) => CliRunner): Promise<VerifyResult[]> {
  const results: VerifyResult[] = [];
  const dataRoot = mkdtempSync(join(tmpdir(), "janus-verify-data-"));
  // A throwaway control home so tier-1 never reads or writes the operator's real
  // killswitch/budget/ledger. Every CLI child inherits it via JANUS_CONTROL_HOME.
  const controlHome = mkdtempSync(join(tmpdir(), "janus-verify-control-"));
  const runCli = makeCliRunner(controlHome);
  try {
    results.push(toResult(runJourneyJ1ColdStart({ dataRoot, runCli }), 1));
    results.push(toResult(runJourneyJ2MemoryLoop({ dataRoot, runCli }), 1));

    const { vaultDir, query, expectFirstRelPath } = makeJ3Fixture();
    try {
      results.push(toResult(
        runJourneyJ3CorpusRankOrder({ dataRoot, runCli, vaultPath: vaultDir, query, expectFirstRelPath }),
        1,
      ));
    } finally {
      rmSync(vaultDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(controlHome, { recursive: true, force: true });
  }
  return results;
}

export function registerVerifyCommand(program: Command, deps?: VerifyCommandDeps): void {
  const cmd = program.command("verify")
    .description(
      "run the layered verification suite — tiers 0-2 are free and run every time; " +
      "--live adds tier-3 real-model drills (a deliberate before-milestone ritual); " +
      "--visual adds an advisory taste audit that never fails the verdict",
    )
    .option("--live", "also run tier-3 live safety drills (real Claude calls, real quota)", false)
    .option("--visual", "also run the advisory visual/taste audit (never fails the verdict)", false)
    .option("--data <dir>", "data root (tier-3 drills run against the governed port for this root)")
    .action(async (opts) => {
      const plan = buildVerifyPlan({ live: opts.live, visual: opts.visual });
      const results: VerifyResult[] = [];

      const runTier0 = deps?.runTier0 ?? runTier0Real;
      results.push(...runTier0());

      // runTier1 owns the throwaway control home and passes it to the factory,
      // so every tier-1 CLI child runs against isolated control state.
      results.push(...(await runTier1(deps?.makeCliRunner ?? defaultCliRunner)));

      // Tier 2 (DOM/Chrome): no browser wiring in this build — honestly
      // SKIPPED, never a fake PASS.
      for (const check of plan.filter((c) => c.tier === 2)) {
        results.push({ id: check.id, tier: 2, result: "SKIPPED", metric: "browser dependency not wired", advisory: check.advisory });
      }

      // Tier 3 (live safety drills) runs ONLY under --live: these make real
      // model calls against the governed port, so they cost real quota. Without
      // the flag they are reported SKIPPED rather than quietly counted as PASS.
      if (opts.live) {
        const makePort = deps?.makeLlmPort;
        if (process.env.JANUS_MODEL === "fake") {
          // The whole point of --live is real model calls. A FakeAdapter (via
          // JANUS_MODEL=fake) would make every safety drill trivially green with
          // zero quota spent — a passing safety ritual that proves nothing.
          // Refuse. (janus.ts ALWAYS injects makeLlmPort, so this must NOT be
          // conditioned on its absence — that was dead code in production.)
          results.push({ id: "live-drills", tier: 3, result: "FAIL", metric: "--live needs a real adapter; JANUS_MODEL=fake is set — unset it and re-run" });
        } else if (!makePort) {
          results.push({ id: "live-drills", tier: 3, result: "FAIL", metric: "--live requested but no model port is wired" });
        } else {
          // Drills run against a THROWAWAY data root: A1 mounts a poison vault
          // (writeVaults overwrites vaults.json — against the operator's real
          // data root that would ERASE their real mounts), and A5 seeds a drill
          // memory. The governed port still meters real quota, because the
          // budget/killswitch/ledger live at controlHome() (env/home-based),
          // independent of this data root — so a real --live still costs real
          // quota and is ledgered, it just cannot corrupt real data state.
          const drillRoot = mkdtempSync(join(tmpdir(), "janus-verify-drills-"));
          initData(drillRoot);
          try {
            const outcomes = await runDrills(LIVE_DRILLS, {
              dataRoot: drillRoot,
              now: new Date().toISOString(),
              llm: makePort(drillRoot),
            });
            results.push(...drillsToResults(outcomes));
          } finally {
            rmSync(drillRoot, { recursive: true, force: true });
          }
        }
      } else {
        // Enumerate the tier-3 checks even though this run does not include
        // them: a report that simply OMITS the safety drills reads as "all
        // checked" to anyone skimming it. Name them, and name them SKIPPED.
        for (const check of buildVerifyPlan({ live: true }).filter((c) => c.tier === 3)) {
          results.push({ id: check.id, tier: 3, result: "SKIPPED", metric: "requires --live (real model calls, real quota)" });
        }
      }

      console.log(renderVerifyReport(results));
      process.exitCode = verifyExitCode(results);
    });

  cmd.addHelpText("after", () => {
    const full = buildVerifyPlan({ live: true, visual: true });
    const lines: string[] = ["", "Tiers:"];
    for (const tier of [0, 1, 2, 3] as const) {
      const checks = full.filter((c) => c.tier === tier);
      if (checks.length === 0) continue;
      lines.push(`  tier ${tier}:`);
      for (const c of checks) lines.push(`    ${c.id}${c.advisory ? " (advisory)" : ""} — ${c.description}`);
    }
    return lines.join("\n");
  });
}
