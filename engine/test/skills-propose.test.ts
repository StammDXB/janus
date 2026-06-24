// engine/test/skills-propose.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { defaultBaselinePath, saveBaseline } from "../src/kernel/eval/baseline.js";
import { proposeSkill } from "../src/kernel/skills/promote.js";
import { readProposal } from "../src/kernel/control/proposal.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";

const NOW = "2026-06-23T10:00:00Z";
const auditorPass = () => new FakeAdapter('{"verdict":"PASS","findings":[]}');

function scratchRepo(): { repo: string; data: string; baseline: string } {
  const repo = mkdtempSync(join(tmpdir(), "janus-prop-repo-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "master");
  git("config", "user.email", "t@t.t"); git("config", "user.name", "t");
  const data = join(repo, "data");
  initData(data);
  const baseline = join(repo, "baseline.json");
  saveBaseline(baseline, []); // empty baseline file
  writeFileSync(join(repo, ".gitignore"), "data/*\n!data/skills/\n");
  git("add", "-A"); git("commit", "-q", "-m", "init");
  return { repo, data, baseline };
}

const goodSpec = (slug: string, marker: string) => ({
  id: `skill:${slug}:contract`, capability: `skill:${slug}`,
  dimension: "capability" as const, tier: "deterministic" as const,
  description: "contract check", assert: { bodyContains: [marker] },
});

describe("BC2 proposeSkill (PROPOSE-only)", () => {
  let env: ReturnType<typeof scratchRepo>;
  beforeEach(() => { env = scratchRepo(); });

  it("a clean skill is auto-merge-eligible (admit=false under PROPOSE-only) and writes a proposal", async () => {
    const r = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "demo",
      description: "demo", body: "This skill does THE-THING.", spec: goodSpec("demo", "THE-THING"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(r.verdict.disposition).toBe("auto-merge-eligible");
    expect(r.verdict.admit).toBe(false);
    const p = readProposal(env.data, r.proposalId);
    expect(p.capabilityId).toBe("skill:demo");
    expect(p.affectedFiles.some((f) => f.includes("data/skills/business/demo/SKILL.md"))).toBe(true);
    expect(existsSync(r.worktreePath)).toBe(true);
  });

  it("a skill whose body misses its declared marker is rejected (eval/coverage)", async () => {
    const r = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "bad",
      description: "bad", body: "this body lacks the marker", spec: goodSpec("bad", "MISSING-MARKER"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(r.verdict.disposition).toBe("reject");
  });

  it("an auditor CONCERN routes to must-propose", async () => {
    const r = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "concern",
      description: "c", body: "does THE-THING", spec: goodSpec("concern", "THE-THING"),
      baselinePath: env.baseline, auditorLlm: new FakeAdapter('{"verdict":"CONCERN","findings":["x"]}'), now: NOW,
    });
    expect(r.verdict.disposition).toBe("must-propose");
  });

  it("rejects a path-traversal slug before touching the filesystem", async () => {
    await expect(proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "../../evil",
      description: "x", body: "does THE-THING", spec: goodSpec("evil", "THE-THING"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    })).rejects.toThrow(/invalid skill slug/);
  });

  it("rejects a skill body containing a secret token before touching the filesystem", async () => {
    await expect(proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "secret-skill",
      description: "skill with secret", body: "use key sk-ABCD0123456789xyz",
      spec: goodSpec("secret-skill", "sk-ABCD0123456789xyz"),
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    })).rejects.toThrow(/secret detected in skill content/);
  });

  it("re-propose of the same slug after a must-propose succeeds (branch does not linger)", async () => {
    const base = {
      dataRoot: env.data, repoRoot: env.repo, realm: "business" as const, slug: "concern",
      description: "c", body: "does THE-THING", spec: goodSpec("concern", "THE-THING"),
      baselinePath: env.baseline, now: NOW,
    };
    const concern = () => new FakeAdapter('{"verdict":"CONCERN","findings":["x"]}');
    const r1 = await proposeSkill({ ...base, auditorLlm: concern() });
    expect(r1.verdict.disposition).toBe("must-propose");
    // Second propose of the SAME slug must not throw "branch already exists".
    const r2 = await proposeSkill({ ...base, auditorLlm: concern() });
    expect(r2.verdict.disposition).toBe("must-propose");
  });
});
