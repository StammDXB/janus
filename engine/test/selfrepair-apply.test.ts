// engine/test/selfrepair-apply.test.ts
//
// Apply-time re-derivation for the reactive self-repair loop (§1.2/§1.5,
// Task 10): applyEngineProposal re-runs worktreeDiffRaw on the LIVE worktree,
// recomputes sha256(diff), and refuses on any mismatch against the hash the
// operator is confirming — then re-classifies, re-verifies, and re-audits
// before merging with git lineage. This is the first human-override merge
// path in Janus's history, so every input to the merge decision is
// recomputed, never trusted from the stored proposal JSON. Uses
// JANUS_CONTROL_HOME (auto-set per test by test/setup.ts) and a fresh
// throwaway git fixture repo per test — never the real ~/.janus, never the
// real janus repo. The propose leg reuses T9's real sandboxed verify (darwin
// only, real tsc + real vitest) against the T6 fixture project
// (test/fixtures/repair-target/), so every test here is darwin-gated too.
import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildProgram } from "../src/cli/janus.js";
import type { AgentPort, AgentTurnArgs, AgentTurnHandle, AgentTurnResult } from "../src/kernel/agent/port.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import { engineConfigPath } from "../src/kernel/control/paths.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { worktreeDiffRaw } from "../src/kernel/control/worktree.js";
import type { CompleteResult, LLMPort } from "../src/kernel/model/port.js";
import { applyEngineProposal } from "../src/kernel/selfrepair/apply.js";
import { readEngineProposal } from "../src/kernel/selfrepair/proposal.js";
import { runEngineRepair } from "../src/kernel/selfrepair/repair.js";

const TEMPLATE_DIR = join(process.cwd(), "test/fixtures/repair-target");
const NOW = "2026-07-12T10:00:00Z";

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

function seedRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "janus-apply-repo-"));
  cleanupDirs.push(repo);
  cpSync(TEMPLATE_DIR, repo, { recursive: true });
  writeFileSync(
    join(repo, "engine/protected.lock.json"),
    `${JSON.stringify(
      { generatedAt: NOW, roots: [], fileList: [], files: { "protected.lock.json": "self" }, selfHash: "self" },
      null,
      2,
    )}\n`,
  );
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t.t"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "init"]);

  const cfgPath = engineConfigPath();
  mkdirSync(join(cfgPath, ".."), { recursive: true });
  writeFileSync(cfgPath, `${JSON.stringify({ integrationBranch: "master" })}\n`);

  return repo;
}

class ScriptedAgentPort implements AgentPort {
  constructor(private readonly apply: (cwd: string) => void) {}
  async startTurn(args: AgentTurnArgs): Promise<AgentTurnHandle> {
    this.apply(args.cwd);
    const result: AgentTurnResult = {
      text: "",
      stopReason: "end_turn",
      sessionId: "s-1",
      numTurns: 1,
      permissionDenialCount: 0,
    };
    async function* generate() {
      yield { kind: "turn-done" as const, stopReason: "end_turn", numTurns: 1 };
    }
    return {
      events: { [Symbol.asyncIterator]: () => generate() },
      async interrupt(): Promise<void> {},
      kill(): void {},
      done: Promise.resolve(result),
    };
  }
}

function passAuditor(): LLMPort {
  return {
    async complete(): Promise<CompleteResult> {
      return { text: '{"verdict":"PASS","findings":[]}', model: "fake-auditor" };
    },
  };
}

const REAL_FIX_SRC =
  "export function subtract(a: number, b: number): number {\n  return a - b;\n}\n\nexport function double(a: number): number {\n  return a * 2;\n}\n";
const RED_PROOF_TEST =
  'import { describe, it, expect } from "vitest";\nimport { subtract } from "../src/calc.js";\ndescribe("subtract (fixed)", () => {\n  it("actually subtracts", () => { expect(subtract(5, 2)).toBe(3); });\n});\n';

function applyRealFix(cwd: string): void {
  writeFileSync(join(cwd, "engine/src/calc.ts"), REAL_FIX_SRC);
  writeFileSync(join(cwd, "engine/test/subtract-fix.test.ts"), RED_PROOF_TEST);
}

async function propose(repo: string, slug: string, kc: InMemoryKeychain): Promise<string> {
  const result = await runEngineRepair({
    repoRoot: repo,
    dataRoot: "/dev/null",
    intent: "fix subtract",
    slug,
    now: NOW,
    deps: { agentPort: new ScriptedAgentPort(applyRealFix), auditorLlm: passAuditor(), keychain: kc },
  });
  if (!result.ok || !result.proposalId) {
    throw new Error(`propose failed: ${result.refusals.join("; ")}`);
  }
  return result.proposalId;
}

describe.skipIf(process.platform !== "darwin")("applyEngineProposal", () => {
  it(
    "happy path: merges with --no-ff lineage, ledgers engine-approved (OPERATOR), marks applied, cleans up worktree+branch",
    async () => {
      const repo = seedRepo();
      const kc = new InMemoryKeychain();
      const proposalId = await propose(repo, "happy", kc);
      const proposal = readEngineProposal(proposalId, kc);

      const result = await applyEngineProposal({
        repoRoot: repo,
        dataRoot: "/dev/null",
        proposalId,
        diffSha256: proposal.diffSha256,
        now: NOW,
        deps: { auditorLlm: passAuditor(), keychain: kc },
      });

      expect(result.applied).toBe(true);
      expect(result.reason).toBeTruthy();
      expect(result.mergeSha).toMatch(/^[0-9a-f]{40}$/);

      const log = git(repo, ["log", "-5", "--pretty=%s"]);
      expect(log).toContain(proposalId);

      const ledgerEntry = readLedger().find(
        (e) => e.type === "engine-approved" && (e.payload as { proposalId?: string })?.proposalId === proposalId,
      );
      expect(ledgerEntry).toBeDefined();
      expect(ledgerEntry?.autonomyLevel).toBe("OPERATOR");
      expect((ledgerEntry?.payload as { diffSha256?: string })?.diffSha256).toBe(proposal.diffSha256);

      const applied = readEngineProposal(proposalId, kc);
      expect(applied.disposition).toBe("applied");

      expect(() => git(repo, ["rev-parse", "--verify", proposal.branch as string])).toThrow();
      const wtList = git(repo, ["worktree", "list"]);
      expect(wtList).not.toContain(proposal.worktreePath as string);
    },
    90_000,
  );

  it("hash mismatch kill-switch: refuses with the OLD hash after the live worktree changed, nothing merged", async () => {
    const repo = seedRepo();
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "mismatch", kc);
    const proposal = readEngineProposal(proposalId, kc);
    const oldHash = proposal.diffSha256;

    // Mutate the live worktree AFTER propose — the hash the operator was
    // shown no longer describes what's actually staged there.
    writeFileSync(join(proposal.worktreePath as string, "engine/src/calc.ts"), `${REAL_FIX_SRC}\n// mutated\n`);

    const before = git(repo, ["log", "--oneline"]);
    const result = await applyEngineProposal({
      repoRoot: repo,
      dataRoot: "/dev/null",
      proposalId,
      diffSha256: oldHash,
      now: NOW,
      deps: { auditorLlm: passAuditor(), keychain: kc },
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toMatch(/diff hash mismatch/);
    const after = git(repo, ["log", "--oneline"]);
    expect(after).toBe(before);
  });

  it("re-classifies at apply time: a Tier-0 file appearing in the worktree is refused even with a matching recomputed hash", async () => {
    const repo = seedRepo();
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "tier0", kc);
    const proposal = readEngineProposal(proposalId, kc);

    writeFileSync(join(proposal.worktreePath as string, "package.json"), "{}\n");
    const { diff } = worktreeDiffRaw(proposal.worktreePath as string);
    const matchingHash = createHash("sha256").update(diff).digest("hex");

    const result = await applyEngineProposal({
      repoRoot: repo,
      dataRoot: "/dev/null",
      proposalId,
      diffSha256: matchingHash,
      now: NOW,
      deps: { auditorLlm: passAuditor(), keychain: kc },
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toMatch(/hard-reject/);
  });

  it("TOCTOU: refuses to merge if the worktree changed DURING verification (post-verify re-pin)", async () => {
    const repo = seedRepo();
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "toctou", kc);
    const proposal = readEngineProposal(proposalId, kc);

    const before = git(repo, ["log", "--oneline"]);

    // A verifier that mutates the live worktree mid-verification (simulating a
    // detached writer that survived the session's process-group kill) and then
    // reports ok. The apply-time hash was pinned to the diff BEFORE verify; the
    // COMMITTED bytes are what must be re-pinned to that same hash right before
    // the merge, or unverified/unclassified/unaudited code lands in the daemon.
    const mutatingVerify: typeof import("../src/kernel/selfrepair/verify.js").verifyCandidate = async () => {
      writeFileSync(
        join(proposal.worktreePath as string, "engine/src/calc.ts"),
        `${REAL_FIX_SRC}\n// injected during verification window\n`,
      );
      return {
        ok: true,
        reasons: [],
        evidence: {
          build: { ok: true, output: "" },
          redProof: { ok: true, failedOnHead: [] },
          noNewRed: { ok: true, newlyFailing: [], retried: [] },
          tamperGuard: { ok: true, restoredTests: [], deletedTests: [] },
        },
      };
    };

    const result = await applyEngineProposal({
      repoRoot: repo,
      dataRoot: "/dev/null",
      proposalId,
      diffSha256: proposal.diffSha256,
      now: NOW,
      deps: { auditorLlm: passAuditor(), keychain: kc, verify: mutatingVerify },
    });

    expect(result.applied).toBe(false);
    expect(result.reason).toMatch(/worktree changed during verification/);
    // Nothing merged: the integration branch history is untouched.
    expect(git(repo, ["log", "--oneline"])).toBe(before);
    // Not marked applied — a corrected re-approval must still be possible.
    expect(readEngineProposal(proposalId, kc).disposition).not.toBe("applied");
  }, 90_000);

  it("double-apply is refused (already applied)", async () => {
    const repo = seedRepo();
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "double", kc);
    const proposal = readEngineProposal(proposalId, kc);

    const first = await applyEngineProposal({
      repoRoot: repo,
      dataRoot: "/dev/null",
      proposalId,
      diffSha256: proposal.diffSha256,
      now: NOW,
      deps: { auditorLlm: passAuditor(), keychain: kc },
    });
    expect(first.applied).toBe(true);

    const second = await applyEngineProposal({
      repoRoot: repo,
      dataRoot: "/dev/null",
      proposalId,
      diffSha256: proposal.diffSha256,
      now: NOW,
      deps: { auditorLlm: passAuditor(), keychain: kc },
    });
    expect(second.applied).toBe(false);
    expect(second.reason).toMatch(/already applied/);
  }, 90_000);
});

describe.skipIf(process.platform !== "darwin")("janus engine CLI", () => {
  it("`janus engine show <id>` prints the diff hash to copy", async () => {
    const repo = seedRepo();
    const dataRoot = mkdtempSync(join(tmpdir(), "janus-apply-data-"));
    cleanupDirs.push(dataRoot);
    initData(dataRoot);
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "cli-show", kc);
    const proposal = readEngineProposal(proposalId, kc);

    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => {
      logs.push(String(m));
    });
    try {
      await buildProgram({ keychain: kc, repoRoot: repo }).parseAsync([
        "node",
        "janus",
        "engine",
        "show",
        proposalId,
        "--data",
        dataRoot,
      ]);
    } finally {
      logSpy.mockRestore();
    }
    expect(logs.join("\n")).toContain(proposal.diffSha256);
  });

  it("`janus engine try <id>` sandboxes the candidate BUILD and SERVE (never a bare node process)", async () => {
    const repo = seedRepo();
    const dataRoot = mkdtempSync(join(tmpdir(), "janus-apply-data-"));
    cleanupDirs.push(dataRoot);
    initData(dataRoot);
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "cli-try", kc);

    let buildSpec: { cmd: string; args: string[] } | undefined;
    let serveSpec: { cmd: string; args: string[] } | undefined;

    const savedExitCode = process.exitCode;
    process.exitCode = 0;
    try {
      await buildProgram({
        keychain: kc,
        repoRoot: repo,
        tryBuild: (spec) => {
          buildSpec = spec;
          return { code: 0 };
        },
        trySpawn: (spec) => {
          serveSpec = spec;
          return { pid: 4242 };
        },
      }).parseAsync(["node", "janus", "engine", "try", proposalId, "--data", dataRoot]);
    } finally {
      // no real server was ever spawned (trySpawn is stubbed) — nothing to kill
    }

    expect(process.exitCode).not.toBe(1);
    // Both subprocesses are wrapped in sandbox-exec, not run as a bare `node`.
    expect(buildSpec?.cmd).toBe("sandbox-exec");
    expect(serveSpec?.cmd).toBe("sandbox-exec");
    expect(serveSpec?.args).toContain("panel");
    expect(serveSpec?.args).toContain("serve");
    // The serve profile (arg after "-f") denies control-plane writes and outbound.
    const serveProfile = readFileSync(serveSpec!.args[1], "utf8");
    expect(serveProfile).toContain(".janus"); // deny-write control home
    expect(serveProfile).toContain("(deny network-outbound)");
    process.exitCode = savedExitCode;
  }, 90_000);

  it("`janus engine try <id>` refuses when the live worktree drifted from the reviewed hash", async () => {
    const repo = seedRepo();
    const dataRoot = mkdtempSync(join(tmpdir(), "janus-apply-data-"));
    cleanupDirs.push(dataRoot);
    initData(dataRoot);
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "cli-try-drift", kc);
    const proposal = readEngineProposal(proposalId, kc);

    // Mutate the worktree AFTER propose — the reviewed hash no longer describes it.
    writeFileSync(join(proposal.worktreePath as string, "engine/src/calc.ts"), `${REAL_FIX_SRC}\n// drifted\n`);

    let buildCalled = false;
    let spawnCalled = false;
    const savedExitCode = process.exitCode;
    process.exitCode = 0;
    const errs: string[] = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation((m?: unknown) => {
      errs.push(String(m));
    });
    try {
      await buildProgram({
        keychain: kc,
        repoRoot: repo,
        tryBuild: () => {
          buildCalled = true;
          return { code: 0 };
        },
        trySpawn: () => {
          spawnCalled = true;
          return { pid: 1 };
        },
      }).parseAsync(["node", "janus", "engine", "try", proposalId, "--data", dataRoot]);
    } finally {
      errSpy.mockRestore();
    }

    expect(process.exitCode).toBe(1);
    expect(errs.join("\n")).toMatch(/no longer matches the reviewed diff hash/);
    // Refused BEFORE building or serving anything.
    expect(buildCalled).toBe(false);
    expect(spawnCalled).toBe(false);
    process.exitCode = savedExitCode;
  }, 90_000);

  it("`janus engine approve <id> --diff-sha <wrong>` exits non-zero with a refusal message", async () => {
    const repo = seedRepo();
    const dataRoot = mkdtempSync(join(tmpdir(), "janus-apply-data-"));
    cleanupDirs.push(dataRoot);
    initData(dataRoot);
    const kc = new InMemoryKeychain();
    const proposalId = await propose(repo, "cli-wrong", kc);

    const savedExitCode = process.exitCode;
    process.exitCode = 0;
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => {
      logs.push(String(m));
    });
    try {
      await buildProgram({ keychain: kc, auditorLlm: passAuditor(), repoRoot: repo }).parseAsync([
        "node",
        "janus",
        "engine",
        "approve",
        proposalId,
        "--diff-sha",
        "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
        "--data",
        dataRoot,
      ]);
    } finally {
      logSpy.mockRestore();
    }
    expect(process.exitCode).toBe(1);
    expect(logs.join("\n")).toMatch(/approve refused/);
    process.exitCode = savedExitCode;
  }, 90_000);
});
