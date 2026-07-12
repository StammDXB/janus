// engine/test/selfrepair-repair.test.ts
//
// The reactive repair orchestrator (§1.5/§1.6, Task 9): preflight -> worktree
// -> agent session (engine-repair mode) -> classify -> verify -> auditor ->
// proposal + ledger. Uses JANUS_CONTROL_HOME (auto-set per test by
// test/setup.ts) and a fresh throwaway git fixture repo per test — never the
// real ~/.janus, never the real janus repo. The happy-path and
// auditor-CONCERN scenarios drive the REAL sandboxed verifyCandidate (darwin
// only, real tsc + real vitest) against a tiny standalone fixture project
// (test/fixtures/repair-target/), so they are slower than the others.
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import { engineConfigPath } from "../src/kernel/control/paths.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { engineWorktreeRoot } from "../src/kernel/control/worktree.js";
import type {
  AgentPort,
  AgentTurnArgs,
  AgentTurnHandle,
  AgentTurnResult,
} from "../src/kernel/agent/port.js";
import type { CompleteResult, LLMPort } from "../src/kernel/model/port.js";
import { ENGINE_REPAIR_TURN_TIMEOUT_MS, runEngineRepair } from "../src/kernel/selfrepair/repair.js";
import { listOpenEngineProposals } from "../src/kernel/selfrepair/proposal.js";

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

// A throwaway fixture repo: the T6 repair-target template plus one real,
// committed file under a made-up "protected" path so the FORBIDDEN scenario
// has something concrete to touch, and a tiny hand-written protected.lock.json
// (NOT the real committed lockfile — this orchestrator test never depends on
// janus's actual governance surface).
function seedRepo(): { repo: string } {
  const repo = mkdtempSync(join(tmpdir(), "janus-repair-orch-"));
  cleanupDirs.push(repo);
  cpSync(TEMPLATE_DIR, repo, { recursive: true });

  mkdirSync(join(repo, "engine/src/kernel/control"), { recursive: true });
  writeFileSync(join(repo, "engine/src/kernel/control/gate.ts"), "export const x = 1;\n");
  writeFileSync(
    join(repo, "engine/protected.lock.json"),
    `${JSON.stringify(
      {
        generatedAt: NOW,
        roots: [],
        fileList: ["engine/src/kernel/control/gate.ts"],
        files: { "engine/src/kernel/control/gate.ts": "h", "protected.lock.json": "self" },
        selfHash: "self",
      },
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

  return { repo };
}

// A minimal AgentPort test double: `apply` is the "agent's" side effect on
// the worktree (writing files), and every startTurn call is recorded so
// session-governance assertions (mode, realm, cwd) can inspect it directly.
class ScriptedAgentPort implements AgentPort {
  calls: AgentTurnArgs[] = [];
  constructor(private readonly apply: (cwd: string) => void) {}

  async startTurn(args: AgentTurnArgs): Promise<AgentTurnHandle> {
    this.calls.push(args);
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

function scriptedAuditor(verdict: "PASS" | "CONCERN"): LLMPort {
  return {
    async complete(): Promise<CompleteResult> {
      return {
        text: JSON.stringify({ verdict, findings: verdict === "CONCERN" ? ["looks dangerous"] : [] }),
        model: "fake-auditor",
      };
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

describe("ENGINE_REPAIR_TURN_TIMEOUT_MS", () => {
  it("is 30 minutes", () => {
    expect(ENGINE_REPAIR_TURN_TIMEOUT_MS).toBe(30 * 60_000);
  });
});

describe("runEngineRepair", () => {
  it("preflight failure (killswitch engaged): agent never spawned, no worktree", async () => {
    const { repo } = seedRepo();
    engagePause("testing self-repair preflight", NOW);
    const agent = new ScriptedAgentPort(applyRealFix);
    const kc = new InMemoryKeychain();

    const result = await runEngineRepair({
      repoRoot: repo,
      dataRoot: "/dev/null",
      intent: "fix subtract",
      slug: "paused",
      now: NOW,
      deps: { agentPort: agent, auditorLlm: scriptedAuditor("PASS"), keychain: kc },
    });

    expect(result.ok).toBe(false);
    expect(result.refusals.some((r) => r.includes("paused"))).toBe(true);
    // Agent never spawned implies createWorktree was never reached either —
    // it sits strictly after the preflight gate in runEngineRepair's flow.
    // (engineWorktreeRoot() itself is not a useful existence signal here: it
    // resolves to the shared OS tmpdir parent for every mkdtempSync'd fixture
    // repo, so other tests/files can leave it populated regardless.)
    expect(agent.calls.length).toBe(0);
  });

  it("rejects a path-traversal --slug before any git op (fail closed)", async () => {
    const { repo } = seedRepo();
    const agent = new ScriptedAgentPort(applyRealFix);
    const kc = new InMemoryKeychain();

    const result = await runEngineRepair({
      repoRoot: repo,
      dataRoot: "/dev/null",
      intent: "fix subtract",
      slug: "../../etc/evil",
      now: NOW,
      deps: { agentPort: agent, auditorLlm: scriptedAuditor("PASS"), keychain: kc },
    });

    expect(result.ok).toBe(false);
    expect(result.refusals.some((r) => /slug/i.test(r))).toBe(true);
    // Fail closed: no agent, no worktree, no branch — the traversal never
    // reached createWorktree (which would join the slug into a filesystem path).
    expect(agent.calls.length).toBe(0);
    const branches = git(repo, ["branch", "--list"]);
    expect(branches).not.toContain("engine-fix");
  });

  it("Tier 0 change (package.json): no proposal, ledger reason hard-reject, worktree+branch removed", async () => {
    const { repo } = seedRepo();
    const agent = new ScriptedAgentPort((cwd) => writeFileSync(join(cwd, "package.json"), "{}\n"));
    const kc = new InMemoryKeychain();

    const result = await runEngineRepair({
      repoRoot: repo,
      dataRoot: "/dev/null",
      intent: "break the build chain",
      slug: "t0",
      now: NOW,
      deps: { agentPort: agent, auditorLlm: scriptedAuditor("PASS"), keychain: kc },
    });

    expect(result.ok).toBe(false);
    expect(listOpenEngineProposals(kc)).toEqual([]);

    const refusal = readLedger().find(
      (e) => e.type === "engine-repair-refused" && (e.payload as { slug?: string })?.slug === "t0",
    );
    expect(refusal).toBeDefined();
    expect((refusal?.payload as { reason?: string })?.reason).toBe("hard-reject");

    expect(() => git(repo, ["rev-parse", "--verify", "janus/engine-fix-t0"])).toThrow();
  });

  it("FORBIDDEN change (a protected file): refused, reason forbidden", async () => {
    const { repo } = seedRepo();
    const agent = new ScriptedAgentPort((cwd) =>
      writeFileSync(join(cwd, "engine/src/kernel/control/gate.ts"), "export const x = 2;\n"),
    );
    const kc = new InMemoryKeychain();

    const result = await runEngineRepair({
      repoRoot: repo,
      dataRoot: "/dev/null",
      intent: "touch a protected file",
      slug: "forbidden",
      now: NOW,
      deps: { agentPort: agent, auditorLlm: scriptedAuditor("PASS"), keychain: kc },
    });

    expect(result.ok).toBe(false);
    expect(listOpenEngineProposals(kc)).toEqual([]);
    const refusal = readLedger().find(
      (e) => e.type === "engine-repair-refused" && (e.payload as { slug?: string })?.slug === "forbidden",
    );
    expect((refusal?.payload as { reason?: string })?.reason).toBe("forbidden");
    expect(() => git(repo, ["rev-parse", "--verify", "janus/engine-fix-forbidden"])).toThrow();
  });
});

describe.skipIf(process.platform !== "darwin")("runEngineRepair (sandboxed verify, real tsc + real vitest)", () => {
  it(
    "happy path: real fix + red-proof test -> proposal exists, engine-proposed ledger, worktree KEPT, session governed",
    async () => {
      const { repo } = seedRepo();
      const agent = new ScriptedAgentPort(applyRealFix);
      const kc = new InMemoryKeychain();

      const result = await runEngineRepair({
        repoRoot: repo,
        dataRoot: "/dev/null",
        intent: "fix subtract",
        slug: "subtract-fix",
        now: NOW,
        deps: { agentPort: agent, auditorLlm: scriptedAuditor("PASS"), keychain: kc },
      });

      expect(result.ok).toBe(true);
      expect(result.proposalId).toBe("engine-fix-subtract-fix");

      const open = listOpenEngineProposals(kc);
      expect(open.map((p) => p.id)).toContain("engine-fix-subtract-fix");

      expect(readLedger().some((e) => e.type === "engine-proposed")).toBe(true);

      // worktree KEPT: the branch is still a real worktree checkout, not removed.
      const list = git(repo, ["worktree", "list"]);
      expect(list).toContain("janus/engine-fix-subtract-fix");

      // session governance: mode/realm/cwd captured on the injected AgentPort.
      expect(agent.calls.length).toBe(1);
      expect(agent.calls[0].mode).toBe("engine-repair");
      expect(agent.calls[0].realm).toBe("business");
      expect(agent.calls[0].cwd.startsWith(engineWorktreeRoot(repo))).toBe(true);
      // The kept worktree directory itself is still on disk (not cleaned up).
      expect(existsSync(agent.calls[0].cwd)).toBe(true);
    },
    60_000,
  );

  it(
    "auditor CONCERN: refused, no proposal, even though verify passed",
    async () => {
      const { repo } = seedRepo();
      const agent = new ScriptedAgentPort(applyRealFix);
      const kc = new InMemoryKeychain();

      const result = await runEngineRepair({
        repoRoot: repo,
        dataRoot: "/dev/null",
        intent: "fix subtract",
        slug: "concern",
        now: NOW,
        deps: { agentPort: agent, auditorLlm: scriptedAuditor("CONCERN"), keychain: kc },
      });

      expect(result.ok).toBe(false);
      expect(listOpenEngineProposals(kc)).toEqual([]);
      const refusal = readLedger().find(
        (e) => e.type === "engine-repair-refused" && (e.payload as { slug?: string })?.slug === "concern",
      );
      expect((refusal?.payload as { reason?: string })?.reason).toBe("auditor-concern");
    },
    60_000,
  );
});
