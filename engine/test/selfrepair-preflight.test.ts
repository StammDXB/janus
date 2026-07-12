// engine/test/selfrepair-preflight.test.ts
//
// Preflight hard gate for the self-repair reactive flow (§1.4). Every check
// runs and ALL failures are reported together — this is a refusal card, not
// a fail-fast throw. Uses JANUS_CONTROL_HOME (auto-set per test by
// test/setup.ts) and a fresh tmp fixture git repo per test — never the real
// ~/.janus, never the real janus repo.
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPreflight } from "../src/kernel/selfrepair/preflight.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { engineConfigPath, controlHome } from "../src/kernel/control/paths.js";
import { spendPath } from "../src/kernel/control/budget.js";

function initFixtureRepo(): { repo: string; branch: string } {
  const repo = mkdtempSync(join(tmpdir(), "janus-preflight-repo-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "feat/janus-alive");
  git("config", "user.email", "t@t.t");
  git("config", "user.name", "t");
  writeFileSync(join(repo, "seed.txt"), "seed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return { repo, branch: "feat/janus-alive" };
}

function seedEngineConfig(integrationBranch: string): void {
  const p = engineConfigPath();
  mkdirSync(join(p, ".."), { recursive: true });
  writeFileSync(p, JSON.stringify({ integrationBranch }) + "\n");
}

const NOW = "2026-07-12T10:00:00Z";

describe("runPreflight", () => {
  let repo: string;

  beforeEach(() => {
    const fx = initFixtureRepo();
    repo = fx.repo;
    seedEngineConfig(fx.branch);
  });

  it("all clear: returns ok:true with a 40-hex headSha", () => {
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(true);
    expect(result.refusals).toEqual([]);
    expect(result.headSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it("refuses with 'paused' when the killswitch is engaged", () => {
    engagePause("testing preflight", NOW);
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.refusals.some((r) => r.includes("paused"))).toBe(true);
  });

  it("refuses with the exact dirty-tree card copy when the tree has uncommitted changes", () => {
    writeFileSync(join(repo, "untracked.txt"), "oops\n");
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.refusals).toContain(
      "You have uncommitted changes in janus. Commit or stash them and ask me again.",
    );
  });

  it("refuses naming both branches when HEAD is not the integration branch", () => {
    execFileSync("git", ["-C", repo, "checkout", "-q", "-b", "some-other-branch"]);
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    const branchRefusal = result.refusals.find((r) => r.includes("some-other-branch"));
    expect(branchRefusal).toBeDefined();
    expect(branchRefusal).toContain("feat/janus-alive");
  });

  it("refuses naming the id when an engine proposal is already open", () => {
    const dir = join(controlHome(), "engine-proposals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "engine-fix-abc.json"), JSON.stringify({ id: "engine-fix-abc" }));
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.refusals.some((r) => r.includes("engine-fix-abc"))).toBe(true);
  });

  it("does not treat an applied/rejected proposal as open", () => {
    const dir = join(controlHome(), "engine-proposals");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "engine-fix-done.json"),
      JSON.stringify({ id: "engine-fix-done", disposition: "applied" }),
    );
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(true);
  });

  it("refuses when today's spend + the run's max budget would exceed the daily cost cap", () => {
    const day = NOW.slice(0, 10);
    const p = spendPath(day);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, JSON.stringify({ calls: 1, tokens: 10, costUSD: 99 }));
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.refusals.some((r) => /budget headroom/.test(r))).toBe(true);
  });

  it("refuses when the daily CALL cap is already reached, even with cost headroom to spare (finding #5)", () => {
    const day = NOW.slice(0, 10);
    const p = spendPath(day);
    mkdirSync(join(p, ".."), { recursive: true });
    // Daily call cap (300) reached, but cost ($1) is far under the $15 cap — the
    // cost-headroom check does NOT fire, so only honoring checkBudget's result
    // catches this. Before the fix the result was discarded and the run proceeded.
    writeFileSync(p, JSON.stringify({ calls: 300, tokens: 10, costUSD: 1 }));
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.refusals.some((r) => /call cap/.test(r))).toBe(true);
    expect(result.refusals.some((r) => /budget headroom/.test(r))).toBe(false);
  });

  it("reports multiple failures together (killswitch AND dirty tree)", () => {
    engagePause("multi", NOW);
    writeFileSync(join(repo, "untracked2.txt"), "oops\n");
    const result = runPreflight({ repoRoot: repo, maxBudgetUsd: 1, now: NOW });
    expect(result.ok).toBe(false);
    expect(result.refusals.length).toBe(2);
  });
});
