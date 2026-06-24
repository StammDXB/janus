// engine/test/skills-apply.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { saveBaseline, loadBaseline } from "../src/kernel/eval/baseline.js";
import { proposeSkill, applySkill } from "../src/kernel/skills/promote.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { readProposal } from "../src/kernel/control/proposal.js";

const NOW = "2026-06-23T10:00:00Z";
const auditorPass = () => new FakeAdapter('{"verdict":"PASS","findings":[]}');

function scratchRepo() {
  const repo = mkdtempSync(join(tmpdir(), "janus-apply-repo-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "master");
  git("config", "user.email", "t@t.t"); git("config", "user.name", "t");
  const data = join(repo, "data"); initData(data);
  const baseline = join(repo, "baseline.json"); saveBaseline(baseline, []);
  writeFileSync(join(repo, ".gitignore"), "data/*\n!data/skills/\n");
  git("add", "-A"); git("commit", "-q", "-m", "init");
  return { repo, data, baseline };
}
const goodSpec = (slug: string, marker: string) => ({
  id: `skill:${slug}:contract`, capability: `skill:${slug}`,
  dimension: "capability" as const, tier: "deterministic" as const,
  description: "contract check", assert: { bodyContains: [marker] },
});

describe("BC2 applySkill (G3 admit + reject)", () => {
  let env: ReturnType<typeof scratchRepo>;
  beforeEach(() => { env = scratchRepo(); });

  it("ADMIT: a clean proposal merges with lineage + records the baseline", async () => {
    const pr = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "apply-demo",
      description: "apply-demo", body: "does THE-THING", spec: goodSpec("apply-demo", "THE-THING"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(pr.verdict.disposition).toBe("auto-merge-eligible");
    const res = await applySkill({
      dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId,
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(res.applied).toBe(true);
    expect(existsSync(join(env.data, "skills", "business", "apply-demo", "SKILL.md"))).toBe(true);
    const log = execFileSync("git", ["-C", env.repo, "log", "--oneline"], { stdio: "pipe" }).toString();
    expect(log).toContain("promote skill:apply-demo");
    expect(loadBaseline(env.baseline)["skill:apply-demo:contract"]).toBe(1);
  });

  it("REJECT: applySkill refuses a non-eligible proposal", async () => {
    const pr = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "apply-bad",
      description: "apply-bad", body: "missing marker", spec: goodSpec("apply-bad", "ABSENT"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(pr.verdict.disposition).toBe("reject");
    const res = await applySkill({
      dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId,
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(res.applied).toBe(false);
  });

  it("double-apply is refused cleanly and the proposal becomes terminal 'applied'", async () => {
    const pr = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "twice",
      description: "twice", body: "does THE-THING", spec: goodSpec("twice", "THE-THING"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(pr.verdict.disposition).toBe("auto-merge-eligible");
    const first = await applySkill({
      dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId,
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(first.applied).toBe(true);
    expect(readProposal(env.data, pr.proposalId).disposition).toBe("applied");
    // Second apply must refuse cleanly — NOT throw ENOENT on the deleted worktree.
    const second = await applySkill({
      dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId,
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(second.applied).toBe(false);
    expect(second.reason).toContain("already applied");
  });
});
