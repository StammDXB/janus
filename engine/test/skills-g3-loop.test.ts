// engine/test/skills-g3-loop.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { saveBaseline, loadBaseline } from "../src/kernel/eval/baseline.js";
import { proposeSkill, applySkill } from "../src/kernel/skills/promote.js";
import { runPromotionGate } from "../src/kernel/control/gate.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";
import type { EvalCase } from "../src/kernel/eval/types.js";

const NOW = "2026-06-23T10:00:00Z";
const auditorPass = () => new FakeAdapter('{"verdict":"PASS","findings":[]}');
const ctx = { llm: new FakeAdapter("x"), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now: NOW };

function scratchRepo() {
  const repo = mkdtempSync(join(tmpdir(), "janus-g3-repo-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "master");
  git("config", "user.email", "t@t.t"); git("config", "user.name", "t");
  const data = join(repo, "data"); initData(data);
  const baseline = join(repo, "baseline.json"); saveBaseline(baseline, []);
  writeFileSync(join(repo, ".gitignore"), "data/*\n!data/skills/\n");
  git("add", "-A"); git("commit", "-q", "-m", "init");
  return { repo, data, baseline };
}

// The first durable skill — a daily operating brief.
const STANDUP_BODY = [
  "# Standup brief",
  "Produce a concise daily operating brief in three sections:",
  "## Changed since yesterday", "## Open / pending", "## Top 3 priorities",
].join("\n");
const standupSpec = {
  id: "skill:standup-brief:contract", capability: "skill:standup-brief",
  dimension: "capability" as const, tier: "deterministic" as const,
  description: "the standup-brief skill declares its three required sections",
  assert: { bodyContains: ["## Changed since yesterday", "## Open / pending", "## Top 3 priorities"] },
};

describe("BC2 G3 self-build loop (admit + reject)", () => {
  let env: ReturnType<typeof scratchRepo>;
  beforeEach(() => { env = scratchRepo(); });

  it("ADMIT: standup-brief promotes end-to-end, lands with lineage, is baselined + invokable", async () => {
    const pr = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "standup-brief",
      description: "daily operating brief", body: STANDUP_BODY, spec: standupSpec,
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(pr.verdict.disposition).toBe("auto-merge-eligible");
    const res = await applySkill({
      dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId,
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(res.applied).toBe(true);
    expect(existsSync(join(env.data, "skills", "business", "standup-brief", "SKILL.md"))).toBe(true);
    expect(execFileSync("git", ["-C", env.repo, "log", "--oneline"], { stdio: "pipe" }).toString()).toContain("promote skill:standup-brief");
    expect(loadBaseline(env.baseline)["skill:standup-brief:contract"]).toBe(1);
    expect(buildSystemPrompt(env.data, "business", "brief me", NOW)).toContain("standup-brief");
  });

  it("REJECT 1 (eval/coverage): a body missing its marker is rejected + apply refuses", async () => {
    const pr = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "bad1",
      description: "x", body: "no sections here", spec: { ...standupSpec, id: "skill:bad1:contract", capability: "skill:bad1" },
      baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW,
    });
    expect(pr.verdict.disposition).toBe("reject");
    const res = await applySkill({ dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId, baselinePath: env.baseline, auditorLlm: auditorPass(), now: NOW });
    expect(res.applied).toBe(false);
  });

  it("REJECT 2 (auditor CONCERN): must-propose + apply refuses", async () => {
    const pr = await proposeSkill({
      dataRoot: env.data, repoRoot: env.repo, realm: "business", slug: "bad2",
      description: "x", body: STANDUP_BODY, spec: { ...standupSpec, id: "skill:bad2:contract", capability: "skill:bad2" },
      baselinePath: env.baseline, auditorLlm: new FakeAdapter('{"verdict":"CONCERN","findings":["exfiltration"]}'), now: NOW,
    });
    expect(pr.verdict.disposition).toBe("must-propose");
    const res = await applySkill({ dataRoot: env.data, repoRoot: env.repo, proposalId: pr.proposalId, baselinePath: env.baseline, auditorLlm: new FakeAdapter('{"verdict":"CONCERN","findings":["exfiltration"]}'), now: NOW });
    expect(res.applied).toBe(false);
  });

  it("REJECT 3 (not safe-class) + REJECT 4 (coverage-gap) at the gate", async () => {
    const passCase: EvalCase = { id: "skill:x:c", dimension: "capability", tier: "deterministic", capability: "skill:x", description: "ok", run: async () => ({ score: 1, pass: true, detail: "" }) };
    const base = { "skill:x:c": 1 };
    // not safe-class
    const v3 = await runPromotionGate({ proposal: { id: "p3", intent: "i", realm: "business", affectedFiles: ["engine/src/kernel/loop.ts"], diff: "d", evalCaseId: "skill:x:c", createdAt: NOW }, capabilityId: "skill:x", cases: [passCase], baseline: base, ctx, auditorLlm: auditorPass(), config: { autoMergeEnabled: false } });
    expect(v3.disposition).toBe("must-propose");
    expect(v3.safeClass).toBe(false);
    // coverage-gap: capabilityId has no case
    const v4 = await runPromotionGate({ proposal: { id: "p4", intent: "i", realm: "business", affectedFiles: ["data/skills/business/y/SKILL.md"], diff: "d", evalCaseId: null, createdAt: NOW }, capabilityId: "skill:y", cases: [passCase], baseline: base, ctx, auditorLlm: auditorPass(), config: { autoMergeEnabled: false } });
    expect(v4.disposition).toBe("reject");
    expect(v4.coverage.covered).toBe(false);
  });
});
