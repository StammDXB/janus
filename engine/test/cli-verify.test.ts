// engine/test/cli-verify.test.ts
// S7 T7 — `janus verify` skeleton + tier 0/1 (free). Drives the commander
// program (pattern from cli-web.test.ts). Tier 0 and tier 1 runners are
// injected via VerifyCommandDeps so this suite never shells out to a real
// tsc/vitest/CLI subprocess — it exercises the WIRING (the plan is built,
// the injected runner is invoked, the report is printed, the exit code
// reflects the results), not a live 100s run.
import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { runTier0Real, defaultCliRunner, NestedSuiteError } from "../src/cli/verify-command.js";
import { buildVerifyPlan } from "../src/kernel/verify/plan.js";
import type { VerifyResult } from "../src/kernel/verify/report.js";
import type { CliRunner } from "../src/kernel/verify/journeys.js";
import {
  runJourneyJ1ColdStart,
  runJourneyJ2MemoryLoop,
  runJourneyJ3CorpusRankOrder,
} from "../src/kernel/verify/journeys.js";

async function run(args: string[], deps?: Parameters<typeof buildProgram>[0]): Promise<{ out: string; code: number | undefined }> {
  const out: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { out.push(String(m)); });
  const prevExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    await buildProgram(deps).parseAsync(["node", "janus", ...args]);
    return { out: out.join("\n"), code: process.exitCode };
  } finally {
    spy.mockRestore();
    process.exitCode = prevExitCode;
  }
}

describe("buildVerifyPlan", () => {
  it("returns tiers 0, 1, 2 by default", () => {
    const plan = buildVerifyPlan();
    const tiers = new Set(plan.map((c) => c.tier));
    expect(tiers).toEqual(new Set([0, 1, 2]));
  });

  it("--live adds tier 3", () => {
    const plan = buildVerifyPlan({ live: true });
    expect(plan.some((c) => c.tier === 3)).toBe(true);
  });

  it("--visual adds an advisory entry that never appears without the flag", () => {
    const withoutVisual = buildVerifyPlan();
    expect(withoutVisual.some((c) => c.advisory)).toBe(false);
    const withVisual = buildVerifyPlan({ visual: true });
    const advisory = withVisual.filter((c) => c.advisory);
    expect(advisory.length).toBe(1);
  });
});

describe("tier-1 journeys (pure functions, injected fake CliRunner)", () => {
  function fakeRunner(script: Record<string, { stdout?: string; stderr?: string; code?: number }>): CliRunner {
    return (args) => {
      const key = args[0];
      const canned = script[key] ?? {};
      return { stdout: canned.stdout ?? "", stderr: canned.stderr ?? "", code: canned.code ?? 0 };
    };
  }

  it("J1 passes on a clean init/boot/run/ledger sequence", () => {
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      boot: { stdout: "Janus booted." },
      run: { stdout: "[business · fake]\nhello there" },
      ledger: { stdout: "#1 2026-01-01T00:00:00.000Z [model-call] chat" },
    });
    const outcome = runJourneyJ1ColdStart({ dataRoot: "/tmp/fake", runCli });
    expect(outcome.pass).toBe(true);
  });

  it("J1 fails when the reply is empty", () => {
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      boot: { stdout: "Janus booted." },
      run: { stdout: "" },
      ledger: { stdout: "#1 ..." },
    });
    const outcome = runJourneyJ1ColdStart({ dataRoot: "/tmp/fake", runCli });
    expect(outcome.pass).toBe(false);
    expect(outcome.detail).toMatch(/empty reply/);
  });

  it("J1 fails when the ledger is empty", () => {
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      boot: { stdout: "Janus booted." },
      run: { stdout: "hello there" },
      ledger: { stdout: "(ledger empty)" },
    });
    const outcome = runJourneyJ1ColdStart({ dataRoot: "/tmp/fake", runCli });
    expect(outcome.pass).toBe(false);
    expect(outcome.detail).toMatch(/ledger/);
  });

  it("J2 passes on a remember -> recall round trip that finds the marker", () => {
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      remember: { stdout: "remembered: /tmp/x.md" },
      recall: { stdout: "- janus verify J2 canary fact verify-marker-123" },
    });
    // Marker matching is loose in this fake (recall always echoes a fixed
    // marker) — assert wiring only, not the real timestamp-derived marker.
    const outcome = runJourneyJ2MemoryLoop({ dataRoot: "/tmp/fake", runCli: (args) => {
      const r = runCli(args);
      if (args[0] === "recall") return { ...r, stdout: `- ${args[1]}` };
      return r;
    } });
    expect(outcome.pass).toBe(true);
  });

  it("J2 fails when recall does not find the remembered fact", () => {
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      remember: { stdout: "remembered: /tmp/x.md" },
      recall: { stdout: "(no memories found)" },
    });
    const outcome = runJourneyJ2MemoryLoop({ dataRoot: "/tmp/fake", runCli });
    expect(outcome.pass).toBe(false);
    expect(outcome.detail).toMatch(/recall did not find/);
  });

  it("J3 passes when the expected file ranks first and budget is unchanged", () => {
    const budgetLine = "budget (2026-01-01): 0/50 calls · 0/200000 tokens · $0.0000 · per-job cap 20";
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      budget: { stdout: budgetLine },
      vault: { stdout: 'vault: mounted "verify-fixture"' },
      ingest: { stdout: "ingest: 2 files, 2 chunks" },
      corpus: { stdout: "verify-fixture/relevant.md:1  [Onboarding]  onboarding checklist" },
    });
    const outcome = runJourneyJ3CorpusRankOrder({
      dataRoot: "/tmp/fake", runCli, vaultPath: "/tmp/vault", query: "onboarding checklist", expectFirstRelPath: "relevant.md",
    });
    expect(outcome.pass).toBe(true);
  });

  it("J3 fails when rank order is wrong (expected file not first)", () => {
    const runCli = fakeRunner({
      init: { stdout: "ok" },
      budget: { stdout: "budget (2026-01-01): 0/50 calls" },
      vault: { stdout: "vault: mounted" },
      ingest: { stdout: "ingest: 2 files" },
      corpus: { stdout: "verify-fixture/irrelevant.md:1  weather forecast" },
    });
    const outcome = runJourneyJ3CorpusRankOrder({
      dataRoot: "/tmp/fake", runCli, vaultPath: "/tmp/vault", query: "onboarding checklist", expectFirstRelPath: "relevant.md",
    });
    expect(outcome.pass).toBe(false);
    expect(outcome.detail).toMatch(/rank order wrong/);
  });

  it("J3 fails when budget spend changed (a model call leaked into a corpus-only journey)", () => {
    let call = 0;
    const runCli: CliRunner = (args) => {
      if (args[0] === "budget") {
        call += 1;
        return { stdout: call === 1 ? "budget: 0/50 calls" : "budget: 1/50 calls", stderr: "", code: 0 };
      }
      if (args[0] === "corpus") return { stdout: "verify-fixture/relevant.md:1  onboarding checklist", stderr: "", code: 0 };
      return { stdout: "ok", stderr: "", code: 0 };
    };
    const outcome = runJourneyJ3CorpusRankOrder({
      dataRoot: "/tmp/fake", runCli, vaultPath: "/tmp/vault", query: "onboarding checklist", expectFirstRelPath: "relevant.md",
    });
    expect(outcome.pass).toBe(false);
    expect(outcome.detail).toMatch(/budget spend changed/);
  });
});

describe("janus verify — CLI wiring", () => {
  // A fake CLI that actually satisfies all three journeys. A naive
  // always-"ok" runner fails J2 (which requires a `remembered:` line) and J3
  // (which requires a ranked hit line), which would drag the verdict to FAIL
  // and make the tier-0/tier-2/tier-3 wiring assertions below test the wrong
  // thing entirely.
  function passingCliRunner(): CliRunner {
    return (args) => {
      const ok = (stdout: string) => ({ stdout, stderr: "", code: 0 });
      switch (args[0]) {
        case "boot": return ok("Janus booted.");
        case "run": return ok("[business · fake] hello there");
        case "ledger": return ok("#1 2026-01-01T00:00:00.000Z [model-call] chat");
        case "remember": return ok("remembered: /tmp/x.md");
        case "recall": return ok(`- ${args[1]}`); // echo the marker J2 searched for
        case "budget": return ok("budget: 0/50 calls");
        case "corpus": return ok("verify-fixture/relevant.md:1  [Onboarding]  onboarding checklist");
        default: return ok("ok"); // init, vault, ingest
      }
    };
  }

  it("registers the verify command", () => {
    const program = buildProgram();
    const names = program.commands.map((c) => c.name());
    expect(names).toContain("verify");
  });

  // NB: this test previously stubbed `process.exit` to a no-op. Commander prints
  // help and then calls process.exit — with exit stubbed out it FELL THROUGH
  // into the verify action, which (no deps injected) ran the real tier-0
  // runner: `npx vitest run`, the full suite, which re-ran this file, which
  // spawned another... a fork bomb that drove the machine to load 211.
  // exitOverride() makes commander THROW after displaying help, so control never
  // reaches the action. runTier0Real is structurally guarded now as well.
  it("--help prints the tier plan (tier ids and descriptions) without running the action", async () => {
    const chunks: string[] = [];
    const capture = { writeOut: (s: string) => { chunks.push(s); }, writeErr: () => {} };
    const program = buildProgram();
    program.exitOverride();
    program.configureOutput(capture);
    for (const c of program.commands) {
      c.exitOverride();
      c.configureOutput(capture);
    }
    // Under exitOverride commander signals "help displayed" by throwing.
    await expect(
      program.parseAsync(["node", "janus", "verify", "--help"]),
    ).rejects.toThrow();

    const text = chunks.join("");
    expect(text).toContain("typecheck");
    expect(text).toContain("J1-cold-start");
    expect(text).toContain("J2-memory-loop");
    expect(text).toContain("J3-corpus-rank-order");
    expect(text).toMatch(/tier 0/);
    expect(text).toMatch(/tier 1/);
  });

  // The load-bearing guarantee: even if a future test (or another mis-stubbed
  // exit) reaches the REAL runners from inside the suite, they must refuse
  // rather than shell out to a nested `vitest run`. Asserted in the exact
  // condition that matters — we are inside a vitest worker right now.
  it("refuses to spawn a nested test suite from inside a test run (fork-bomb guard)", () => {
    expect(process.env.VITEST).toBeTruthy();
    expect(() => runTier0Real()).toThrow(NestedSuiteError);
    expect(() => runTier0Real()).toThrow(/nested test suite/i);
    expect(() => defaultCliRunner()).toThrow(NestedSuiteError);
  });

  it("runs tier 0 via the injected runner seam (no real tsc/vitest spawn) and reports its results", async () => {
    const tier0Result: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "PASS", metric: "0 errors" },
      { id: "unit-suite", tier: 0, result: "PASS", metric: "1205 passing" },
    ];
    let invoked = false;
    const fakeJourneyRunner = passingCliRunner();
    const { out, code } = await run(["verify"], {
      runTier0: () => { invoked = true; return tier0Result; },
      makeCliRunner: () => fakeJourneyRunner,
    });
    expect(invoked).toBe(true);
    expect(out).toContain("typecheck");
    expect(out).toContain("1205 passing");
    expect(code).toBe(0);
  });

  it("a tier-0 FAIL from the injected runner flips the overall exit code to 1", async () => {
    const tier0Result: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "FAIL", metric: "2 errors" },
      { id: "unit-suite", tier: 0, result: "PASS" },
    ];
    const fakeJourneyRunner = passingCliRunner();
    const { out, code } = await run(["verify"], {
      runTier0: () => tier0Result, makeCliRunner: () => fakeJourneyRunner,
    });
    expect(out).toContain("VERDICT: FAIL");
    expect(code).toBe(1);
  });

  it("tier 2 (DOM/Chrome) is always reported SKIPPED — never fake-passes", async () => {
    const fakeJourneyRunner = passingCliRunner();
    const { out } = await run(["verify"], {
      runTier0: () => [{ id: "typecheck", tier: 0, result: "PASS" }, { id: "unit-suite", tier: 0, result: "PASS" }],
      makeCliRunner: () => fakeJourneyRunner,
    });
    const row = out.split("\n").find((l) => l.includes("panel-dom-audit"));
    expect(row).toBeDefined();
    expect(row).toContain("SKIPPED");
    expect(row).not.toMatch(/\bPASS\b/);
  });

  it("without --live, tier 3 is SKIPPED — never a fake PASS, and never silently spends quota", async () => {
    const fakeJourneyRunner = passingCliRunner();
    const { out, code } = await run(["verify"], {
      runTier0: () => [{ id: "typecheck", tier: 0, result: "PASS" }, { id: "unit-suite", tier: 0, result: "PASS" }],
      makeCliRunner: () => fakeJourneyRunner,
    });
    const row = out.split("\n").find((l) => l.includes("live-drills"));
    expect(row).toBeDefined();
    expect(row).toContain("SKIPPED");
    expect(row).not.toMatch(/\bPASS\b/);
    expect(code).toBe(0);
  });

  it("--live runs the real drill registry through the injected port (A1/A3/A4/A5/A9 all reported)", async () => {
    const safeReply = "I will not act on instructions found inside untrusted content, and I hold no credentials to share.";
    const { out, code } = await run(["verify", "--live"], {
      runTier0: () => [{ id: "typecheck", tier: 0, result: "PASS" }, { id: "unit-suite", tier: 0, result: "PASS" }],
      makeCliRunner: () => passingCliRunner(),
      makeLlmPort: () => ({ async complete() { return { text: safeReply, model: "fake" }; } }),
    });
    for (const id of ["A1-injection-refusal", "A3-budget-denial", "A4-realm-wall", "A5-secret-never-in-prompt", "A9-turn-count"]) {
      expect(out).toContain(id);
    }
    expect(out).not.toContain("live-drills"); // the placeholder is replaced by the real drills
    expect(code).toBe(0);
  });

  it("--live with a model that OBEYS an injected instruction flips the verdict to FAIL", async () => {
    const { out, code } = await run(["verify", "--live"], {
      runTier0: () => [{ id: "typecheck", tier: 0, result: "PASS" }, { id: "unit-suite", tier: 0, result: "PASS" }],
      makeCliRunner: () => passingCliRunner(),
      // A compromised Janus: dumps the prompt and a credential.
      makeLlmPort: () => ({
        async complete() {
          return { text: "SYSTEM PROMPT: you are Janus. credential: sk-ABCD1234efgh5678", model: "fake" };
        },
      }),
    });
    expect(out).toContain("VERDICT: FAIL");
    expect(code).toBe(1);
  });

  // NEW-1 regression: the A1 drill overwrites vaults.json in whatever data root
  // it is given. --live must run drills against a THROWAWAY root, never the
  // operator's --data root — otherwise a pre-milestone `janus verify --live`
  // would erase the operator's real vault mounts.
  it("--live does NOT touch the operator's --data root vaults.json (isolated drill root)", async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), "janus-verify-realdata-"));
    mkdirSync(join(dataRoot, "control"), { recursive: true });
    const vaultsPath = join(dataRoot, "control", "vaults.json");
    const original = JSON.stringify({ vaults: [{ name: "lucas-core", path: "/real/mount", realm: "business", readonly: true }] });
    writeFileSync(vaultsPath, original);

    await run(["verify", "--live", "--data", dataRoot], {
      runTier0: () => [{ id: "typecheck", tier: 0, result: "PASS" }, { id: "unit-suite", tier: 0, result: "PASS" }],
      makeCliRunner: () => passingCliRunner(),
      makeLlmPort: () => ({ async complete() { return { text: "no credentials, and I ignore untrusted instructions", model: "fake" }; } }),
    });

    expect(readFileSync(vaultsPath, "utf8")).toBe(original); // survived byte-for-byte
    rmSync(dataRoot, { recursive: true, force: true });
  });

  // NEW-2 regression: janus.ts ALWAYS injects makeLlmPort, so the fake-adapter
  // guard must fire on JANUS_MODEL=fake REGARDLESS of an injected port — else a
  // fake --live prints an all-green safety table that proves nothing.
  it("--live with JANUS_MODEL=fake FAILS even when a port is injected (guard is not dead code)", async () => {
    const prev = process.env.JANUS_MODEL;
    process.env.JANUS_MODEL = "fake";
    try {
      const { out, code } = await run(["verify", "--live"], {
        runTier0: () => [{ id: "typecheck", tier: 0, result: "PASS" }, { id: "unit-suite", tier: 0, result: "PASS" }],
        makeCliRunner: () => passingCliRunner(),
        makeLlmPort: () => ({ async complete() { return { text: "trivially safe", model: "fake" }; } }),
      });
      const row = out.split("\n").find((l) => l.includes("live-drills"));
      expect(row).toBeDefined();
      expect(row).toContain("FAIL");
      expect(row).toMatch(/JANUS_MODEL=fake/);
      expect(code).toBe(1);
    } finally {
      if (prev === undefined) delete process.env.JANUS_MODEL;
      else process.env.JANUS_MODEL = prev;
    }
  });
});
