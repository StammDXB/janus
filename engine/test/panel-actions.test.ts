// engine/test/panel-actions.test.ts — TDD: written before panel/actions.ts
import { describe, it, expect, beforeEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { isPaused } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import { loadControlConfig } from "../src/kernel/control/config.js";
import { loadWebAllowlist } from "../src/kernel/web/allowlist.js";
import { readProposal, writeProposal } from "../src/kernel/control/proposal.js";
import { createWorktree } from "../src/kernel/control/worktree.js";
import { readEngineProposal, writeEngineProposal, type EngineProposal } from "../src/kernel/selfrepair/proposal.js";
import { runPanelAction } from "../src/kernel/panel/actions.js";

const NOW = "2026-06-24T00:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-panel-actions-"));
  initData(d);
  return d;
}

// Mirrors panel-engine-proposal.test.ts's fixtureProposal — a fully-formed,
// already-verified EngineProposal ready to be HMAC-stamped via writeEngineProposal.
function fixtureEngineProposal(overrides: Partial<EngineProposal> = {}): EngineProposal {
  return {
    id: "engine-fix-reject-me",
    intent: "the thing is broken",
    realm: "business",
    affectedFiles: ["engine/src/x.ts"],
    diff: "diff --git a/engine/src/x.ts b/...\n+fixed\n",
    evalCaseId: null,
    createdAt: NOW,
    kind: "engine-change",
    tier: "gated",
    diffSha256: "a".repeat(64),
    baseHead: "b".repeat(40),
    evidence: {
      build: { ok: true, output: "" },
      redProof: { ok: true, failedOnHead: [] },
      noNewRed: { ok: true, newlyFailing: [], retried: [] },
      tamperGuard: { ok: true, restoredTests: [], deletedTests: [] },
    },
    auditorVerdict: "PASS",
    ...overrides,
  };
}

function git(repo: string, args: string[]): void {
  execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
}

describe("runPanelAction", () => {
  let dataRoot: string;
  const realm = "business" as const;
  // repoRoot and baselinePath are needed for approve-proposal; for other actions we use a fake path.
  const repoRoot = "/tmp/fake-repo-does-not-need-to-exist";
  const baselinePath = "/tmp/fake-baseline.json";
  const llm = new FakeAdapter("10"); // scorer always returns "10"
  const auditorLlm = new FakeAdapter('{"verdict":"PASS"}');

  beforeEach(() => {
    dataRoot = makeScratch();
  });

  // ── pause ─────────────────────────────────────────────────────────────────

  it("pause — flips isPaused true and writes a panel-action ledger entry", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "pause", args: { reason: "test pause" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(isPaused()).toBe(true);
    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "pause");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  // ── resume ────────────────────────────────────────────────────────────────

  it("resume — flips isPaused false and ledgers resume", async () => {
    // First pause it
    await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "pause", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(isPaused()).toBe(true);

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "resume", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(isPaused()).toBe(false);
    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "resume");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  // ── reflect ───────────────────────────────────────────────────────────────

  it("reflect — completes ok and writes a panel-action ledger entry", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reflect", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "reflect");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("AUTO");
  });

  // ── reindex ───────────────────────────────────────────────────────────────

  it("reindex — completes ok and writes a panel-action ledger entry", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reindex", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "reindex");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("AUTO");
  });

  // ── unknown ───────────────────────────────────────────────────────────────

  it("unknown action — returns {ok:false} without throwing", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "no-such-action", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toContain("no-such-action");
  });

  // ── approve-proposal (non-existent id) ───────────────────────────────────

  it("approve-proposal with non-existent id — returns {ok:false} not a crash", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "approve-proposal", args: { id: "does-not-exist" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toBeDefined();
  });

  // ── reject-proposal ───────────────────────────────────────────────────────

  it("reject-proposal — regular proposal: marks disposition rejected and ledgers OPERATOR", async () => {
    writeProposal(dataRoot, {
      id: "skill-foo", intent: "add a skill", realm,
      affectedFiles: [], diff: "", evalCaseId: null, createdAt: NOW,
      capabilityId: "skill:foo", disposition: "must-propose",
    });

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reject-proposal", args: { id: "skill-foo" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(readProposal(dataRoot, "skill-foo").disposition).toBe("rejected");

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "reject-proposal:skill-foo");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  it("reject-proposal — missing id — returns {ok:false}", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reject-proposal", args: {},
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toContain("args.id");
  });

  it("reject-proposal — non-existent regular proposal id — returns {ok:false} not a crash", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reject-proposal", args: { id: "does-not-exist" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toBeDefined();
  });

  it("reject-proposal — non-existent engine proposal id — returns {ok:false} not a crash", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reject-proposal", args: { id: "engine-fix-does-not-exist" },
      now: NOW, llm, auditorLlm, keychain: new InMemoryKeychain(),
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toBeDefined();
  });

  it("reject-proposal — an already-applied engine proposal refuses without touching the worktree", async () => {
    const kc = new InMemoryKeychain();
    writeEngineProposal(fixtureEngineProposal({
      id: "engine-fix-applied", disposition: "applied",
      // Deliberately nonexistent — if the applied-guard didn't fire BEFORE the
      // worktree removal, this path would throw (git error), not return {ok:false}.
      worktreePath: "/tmp/janus-does-not-exist-and-must-not-be-touched",
      branch: "engine/does-not-matter",
    }), kc);

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "reject-proposal", args: { id: "engine-fix-applied" },
      now: NOW, llm, auditorLlm, keychain: kc,
    });
    expect(res.ok).toBe(false);
    expect(res.detail).toContain("already applied");
  });

  // ── set-budget ────────────────────────────────────────────────────────────

  it("set-budget — valid dailyCallCap updates control config and ledgers OPERATOR", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "set-budget", args: { dailyCallCap: 500 },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadControlConfig().budget.dailyCallCap).toBe(500);

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "set-budget:dailyCallCap=500");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  it("set-budget — sets the dailyCostCapUSD (the cap operators actually hit)", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "set-budget", args: { dailyCostCapUSD: 50 },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadControlConfig().budget.dailyCostCapUSD).toBe(50);
  });

  it("set-budget — rejects an out-of-range dailyCostCapUSD and leaves the config unchanged", async () => {
    const before = loadControlConfig().budget.dailyCostCapUSD;
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "set-budget", args: { dailyCostCapUSD: 100000 },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(loadControlConfig().budget.dailyCostCapUSD).toBe(before);
  });

  it.each([0, -5, 12.5, 1_000_000])(
    "set-budget — rejects invalid dailyCallCap %s and leaves the config unchanged",
    async (bad) => {
      const before = loadControlConfig().budget.dailyCallCap;
      const res = await runPanelAction({
        dataRoot, realm, repoRoot, baselinePath,
        name: "set-budget", args: { dailyCallCap: bad },
        now: NOW, llm, auditorLlm,
      });
      expect(res.ok).toBe(false);
      expect(res.detail).toBeDefined();
      expect(loadControlConfig().budget.dailyCallCap).toBe(before);
    },
  );

  it("set-budget — rejects a non-numeric dailyCallCap and leaves the config unchanged", async () => {
    const before = loadControlConfig().budget.dailyCallCap;
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "set-budget", args: { dailyCallCap: "500" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(loadControlConfig().budget.dailyCallCap).toBe(before);
  });

  // ── web-enable / web-disable / web-allow / web-remove ────────────────────

  it("web-enable — sets webEnabled true and ledgers OPERATOR", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-enable", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadControlConfig().webEnabled).toBe(true);

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "web-enable");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  it("web-disable — sets webEnabled false and ledgers OPERATOR", async () => {
    await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-enable", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(loadControlConfig().webEnabled).toBe(true);

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-disable", args: {}, now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadControlConfig().webEnabled).toBe(false);

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "web-disable");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  it("web-allow — valid domain is added to loadWebAllowlist().allow and ledgers OPERATOR", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-allow", args: { domain: "docs.anthropic.com" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadWebAllowlist().allow).toContain("docs.anthropic.com");

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "web-allow:docs.anthropic.com");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });

  it("web-allow — a *.suffix wildcard domain is accepted", async () => {
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-allow", args: { domain: "*.example.com" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadWebAllowlist().allow).toContain("*.example.com");
  });

  it("web-allow — an empty domain returns {ok:false} and leaves the allowlist unchanged", async () => {
    const before = loadWebAllowlist().allow;
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-allow", args: { domain: "" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(loadWebAllowlist().allow).toEqual(before);
  });

  it("web-allow — a domain containing a space returns {ok:false} and leaves the allowlist unchanged", async () => {
    const before = loadWebAllowlist().allow;
    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-allow", args: { domain: "evil host.com" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(false);
    expect(loadWebAllowlist().allow).toEqual(before);
  });

  it("web-remove — removes a host from the allowlist and ledgers OPERATOR", async () => {
    await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-allow", args: { domain: "docs.anthropic.com" },
      now: NOW, llm, auditorLlm,
    });
    expect(loadWebAllowlist().allow).toContain("docs.anthropic.com");

    const res = await runPanelAction({
      dataRoot, realm, repoRoot, baselinePath,
      name: "web-remove", args: { domain: "docs.anthropic.com" },
      now: NOW, llm, auditorLlm,
    });
    expect(res.ok).toBe(true);
    expect(loadWebAllowlist().allow).not.toContain("docs.anthropic.com");

    const ledger = readLedger();
    const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "web-remove:docs.anthropic.com");
    expect(entry).toBeDefined();
    expect(entry?.autonomyLevel).toBe("OPERATOR");
  });
});

describe("runPanelAction — reject-proposal (engine, real worktree)", () => {
  it("removes the worktree + branch, marks the record rejected, and ledgers OPERATOR", async () => {
    const dataRoot = makeScratch();
    const repo = mkdtempSync(join(tmpdir(), "janus-reject-repo-"));
    const llm = new FakeAdapter("10");
    const auditorLlm = new FakeAdapter('{"verdict":"PASS"}');
    try {
      git(repo, ["init", "-q", "-b", "master"]);
      git(repo, ["config", "user.email", "t@t.t"]);
      git(repo, ["config", "user.name", "t"]);
      writeFileSync(join(repo, "seed.txt"), "seed\n");
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-q", "-m", "init"]);

      const wt = join(tmpdir(), `janus-reject-wt-${process.pid}`);
      const branch = "janus/engine-fix-reject-me";
      createWorktree(repo, wt, branch);

      const kc = new InMemoryKeychain();
      writeEngineProposal(fixtureEngineProposal({ worktreePath: wt, branch }), kc);

      const res = await runPanelAction({
        dataRoot, realm: "business", repoRoot: repo, baselinePath: "/tmp/fake-baseline.json",
        name: "reject-proposal", args: { id: "engine-fix-reject-me" },
        now: NOW, llm, auditorLlm, keychain: kc,
      });

      expect(res.ok).toBe(true);
      expect(existsSync(wt)).toBe(false);
      const branches = execFileSync("git", ["-C", repo, "branch", "--list", branch], { stdio: "pipe" }).toString();
      expect(branches.trim()).toBe("");
      expect(readEngineProposal("engine-fix-reject-me", kc).disposition).toBe("rejected");

      const ledger = readLedger();
      const entry = ledger.find((e) => e.type === "panel-action" && e.detail === "reject-proposal:engine-fix-reject-me");
      expect(entry).toBeDefined();
      expect(entry?.autonomyLevel).toBe("OPERATOR");
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(dataRoot, { recursive: true, force: true });
    }
  });
});
