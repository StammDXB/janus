// engine/src/kernel/skills/promote.ts
import { writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Realm } from "../realm.js";
import type { LLMPort } from "../model/port.js";
import type { Baseline } from "../eval/types.js";
import { FakeAdapter } from "../model/adapters/fake.js";
import { FakeJudge } from "../eval/judge.js";
import { loadBaseline } from "../eval/baseline.js";
import { runPromotionGate, type GateVerdict } from "../control/gate.js";
import { loadControlConfig } from "../control/config.js";
import { appendLedger } from "../control/ledger.js";
import {
  type Proposal, writeProposal,
} from "../control/proposal.js";
import {
  createWorktree, worktreeDiff, removeWorktree, worktreeRoot, deleteBranch,
} from "../control/worktree.js";
import { writeSkill, skillDir } from "./skill.js";
import { type SkillEvalSpec, loadSkillEvalCases } from "./eval-spec.js";
import { containsSecret } from "../memory/gate.js";

export interface ProposeSkillArgs {
  dataRoot: string; repoRoot: string; realm: Realm; slug: string;
  description: string; body: string; spec: SkillEvalSpec;
  baselinePath: string; auditorLlm: LLMPort; now: string;
}
export interface ProposeSkillResult {
  verdict: GateVerdict; proposalId: string; worktreePath: string; branch: string;
}

// Deterministic ctx — skill eval-cases never call a model (the auditor does).
function detCtx(now: string) {
  return { llm: new FakeAdapter("(skill eval: model unused)"), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now };
}

export async function proposeSkill(args: ProposeSkillArgs): Promise<ProposeSkillResult> {
  const { dataRoot, repoRoot, realm, slug, description, body, spec, baselinePath, auditorLlm, now } = args;
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug)) {
    throw new Error(`invalid skill slug: ${slug}`);
  }
  if (containsSecret(`${description}\n${body}`)) {
    throw new Error("secret detected in skill content — refusing to propose");
  }
  const proposalId = `skill-${slug}`;
  const branch = `janus/skill-${slug}`;
  const worktreePath = join(worktreeRoot(repoRoot), proposalId);

  // 1. Isolated worktree; write SKILL.md + eval-case.json (DATA → safe-class).
  // Prune any stale orphan directory from a previous crashed run before creating fresh.
  // rmSync instead of removeWorktree: the old repo is gone so git can't manage it.
  if (existsSync(worktreePath)) rmSync(worktreePath, { recursive: true, force: true });
  createWorktree(repoRoot, worktreePath, branch);
  const wtData = join(worktreePath, "data");
  writeSkill(wtData, { name: slug, description, realm, tier: "durable", body });
  const dir = skillDir(wtData, realm, "durable", slug);
  writeFileSync(join(dir, "eval-case.json"), JSON.stringify(spec, null, 2) + "\n");

  // 2. Build the proposal artifact from the worktree diff.
  const { diff, affectedFiles } = worktreeDiff(worktreePath);

  // 3. Gate: never-downgrade + coverage + auditor + safe-class. Candidate baseline
  //    optimistically grants the new case its target score; a failing run regresses → reject.
  const cases = loadSkillEvalCases(dir);
  const candidate: Baseline = { ...loadBaseline(baselinePath), [spec.id]: 1 };
  const cfg = loadControlConfig(dataRoot);
  const proposal: Proposal = {
    id: proposalId, intent: `promote skill ${slug}: ${description}`, realm,
    affectedFiles, diff, evalCaseId: spec.id, createdAt: now,
    capabilityId: spec.capability, branch, worktreePath,
  };
  const verdict = await runPromotionGate({
    proposal, capabilityId: spec.capability, cases, baseline: candidate,
    ctx: detCtx(now), auditorLlm, config: { autoMergeEnabled: cfg.autoMergeEnabled },
  });

  // 4. Persist proposal + ledger. Keep the worktree only if it could be applied.
  writeProposal(dataRoot, { ...proposal, disposition: verdict.disposition });
  appendLedger(dataRoot, {
    type: "skill-proposed", detail: `${spec.capability} → ${verdict.disposition}`,
    autonomyLevel: "AUTO", verdict: verdict.disposition,
    payload: { proposalId, reasons: verdict.reasons },
  }, now);
  if (verdict.disposition !== "auto-merge-eligible") {
    removeWorktree(repoRoot, worktreePath);
    deleteBranch(repoRoot, branch); // free the deterministic branch name for re-propose
  }

  return { verdict, proposalId, worktreePath, branch };
}

// ── BC2: applySkill — operator sign-off → merge lineage → record baseline ────

import { readProposal } from "../control/proposal.js";
import { commitWorktree, mergeBranch } from "../control/worktree.js";
import { runEvalSuite } from "../eval/runner.js";
import { saveBaseline } from "../eval/baseline.js";
import { reindexSkills } from "./index-db.js";

export interface ApplySkillArgs {
  dataRoot: string; repoRoot: string; proposalId: string;
  baselinePath: string; auditorLlm: LLMPort; now: string;
}
export interface ApplySkillResult { applied: boolean; reason: string; }

function extractSlug(capabilityId: string): string {
  return capabilityId.replace(/^skill:/, "");
}

export async function applySkill(args: ApplySkillArgs): Promise<ApplySkillResult> {
  const { dataRoot, repoRoot, proposalId, baselinePath, auditorLlm, now } = args;
  const p = readProposal(dataRoot, proposalId);
  if (!p.worktreePath || !p.branch || !p.capabilityId || !p.evalCaseId || !p.realm) {
    return { applied: false, reason: "proposal is not a skill promotion (missing promotion fields)" };
  }
  if (p.disposition === "applied") {
    return { applied: false, reason: "proposal was already applied" };
  }
  // Hard safety block: reject/must-propose dispositions are never operator-overridable.
  // proposeSkill already removed the worktree for non-eligible proposals, so check first.
  if (p.disposition !== "auto-merge-eligible") {
    return { applied: false, reason: `sign-off blocked (${p.disposition}): proposal was not auto-merge-eligible at proposal time` };
  }
  const slug = extractSlug(p.capabilityId);
  const wtSkillDir = join(p.worktreePath, "data", "skills", p.realm, slug);
  const cases = loadSkillEvalCases(wtSkillDir);
  const candidate: Baseline = { ...loadBaseline(baselinePath), [p.evalCaseId]: 1 };
  const cfg = loadControlConfig(dataRoot);

  // Re-derive the diff from the LIVE worktree so the apply-time gate's safe-class
  // check + auditor reflect the actual staged contents at sign-off (not stale propose-time metadata).
  const { diff, affectedFiles } = worktreeDiff(p.worktreePath);
  const liveProposal = { ...p, diff, affectedFiles };

  // Re-verify the gate on sign-off; admit ONLY a clean auto-merge-eligible verdict.
  const verdict = await runPromotionGate({
    proposal: liveProposal, capabilityId: p.capabilityId, cases, baseline: candidate,
    ctx: detCtx(now), auditorLlm, config: { autoMergeEnabled: cfg.autoMergeEnabled },
  });
  if (verdict.disposition !== "auto-merge-eligible") {
    return { applied: false, reason: `sign-off blocked (${verdict.disposition}): ${verdict.reasons.join("; ")}` };
  }

  // Commit worktree, merge with git lineage, then clean up the worktree.
  commitWorktree(p.worktreePath, `skill: promote ${p.capabilityId}`);
  mergeBranch(repoRoot, p.branch, `promote ${p.capabilityId} (proposal ${p.id})`);
  removeWorktree(repoRoot, p.worktreePath);
  deleteBranch(repoRoot, p.branch); // free the branch name so this capability can be re-proposed later
  writeProposal(dataRoot, { ...p, disposition: "applied" }); // terminal: merge is irreversible

  // Run eval suite against the merged data, record baseline, rebuild skills index.
  const mergedSkillDir = join(dataRoot, "skills", p.realm, slug);
  const mergedCases = loadSkillEvalCases(mergedSkillDir);
  const results = await runEvalSuite(mergedCases, detCtx(now), { tiers: ["deterministic", "live"] });
  saveBaseline(baselinePath, results.filter((r) => r.pass));
  reindexSkills(dataRoot);
  appendLedger(dataRoot, {
    type: "skill-promoted", detail: p.capabilityId, autonomyLevel: "OPERATOR",
    verdict: verdict.disposition, payload: { proposalId: p.id, branch: p.branch },
  }, now);
  return { applied: true, reason: "promoted with git lineage + baseline recorded" };
}
