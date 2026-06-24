// engine/src/kernel/panel/promote.ts
import { writeFileSync, existsSync, rmSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Realm } from "../realm.js";
import type { LLMPort } from "../model/port.js";
import type { Baseline } from "../eval/types.js";
import { FakeAdapter } from "../model/adapters/fake.js";
import { FakeJudge } from "../eval/judge.js";
import { loadBaseline } from "../eval/baseline.js";
import { runPromotionGate, type GateVerdict } from "../control/gate.js";
import { loadControlConfig } from "../control/config.js";
import { appendLedger } from "../control/ledger.js";
import { type Proposal, writeProposal } from "../control/proposal.js";
import { createWorktree, worktreeDiff, removeWorktree, worktreeRoot, deleteBranch } from "../control/worktree.js";
import { containsSecret } from "../memory/gate.js";
import { layoutPath } from "./layout.js";
import { loadPanelEvalCase, PANEL_EVAL_CASE_ID, PANEL_CAPABILITY } from "./eval-case.js";

const PROPOSAL_ID = "panel-layout";
const BRANCH = "janus/panel-layout";

function detCtx(now: string) {
  return { llm: new FakeAdapter("(panel eval: model unused)"), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now };
}

export interface ProposePanelArgs {
  dataRoot: string; repoRoot: string; realm: Realm; newLayoutJson: string;
  baselinePath: string; auditorLlm: LLMPort; now: string;
}
export interface ProposePanelResult {
  verdict: GateVerdict; proposalId: string; worktreePath: string; branch: string;
}

export async function proposePanelLayout(args: ProposePanelArgs): Promise<ProposePanelResult> {
  const { dataRoot, repoRoot, realm, newLayoutJson, baselinePath, auditorLlm, now } = args;
  if (containsSecret(newLayoutJson)) {
    throw new Error("secret detected in panel layout — refusing to propose");
  }
  const worktreePath = join(worktreeRoot(repoRoot), PROPOSAL_ID);

  // 1. Isolated worktree; write the candidate layout (DATA → safe-class).
  if (existsSync(worktreePath)) rmSync(worktreePath, { recursive: true, force: true });
  createWorktree(repoRoot, worktreePath, BRANCH);
  const wtData = join(worktreePath, "data");
  const wtLayout = layoutPath(wtData);
  mkdirSync(dirname(wtLayout), { recursive: true });
  writeFileSync(wtLayout, newLayoutJson);

  // 2. Proposal artifact from the worktree diff.
  const { diff, affectedFiles } = worktreeDiff(worktreePath);

  // 3. Gate: the panel eval-case validates the candidate layout; candidate baseline
  //    optimistically grants it the target score, so an INVALID layout regresses → reject.
  const cases = [loadPanelEvalCase(wtData)];
  const candidate: Baseline = { ...loadBaseline(baselinePath), [PANEL_EVAL_CASE_ID]: 1 };
  const cfg = loadControlConfig(dataRoot);
  const proposal: Proposal = {
    id: PROPOSAL_ID, intent: "update control panel layout", realm,
    affectedFiles, diff, evalCaseId: PANEL_EVAL_CASE_ID, createdAt: now,
    capabilityId: PANEL_CAPABILITY, branch: BRANCH, worktreePath,
  };
  const verdict = await runPromotionGate({
    proposal, capabilityId: PANEL_CAPABILITY, cases, baseline: candidate,
    ctx: detCtx(now), auditorLlm, config: { autoMergeEnabled: cfg.autoMergeEnabled },
  });

  // 4. Persist proposal + ledger; keep the worktree only if it could be applied.
  writeProposal(dataRoot, { ...proposal, disposition: verdict.disposition });
  appendLedger(dataRoot, {
    type: "panel-proposed", detail: `${PANEL_CAPABILITY} → ${verdict.disposition}`,
    autonomyLevel: "AUTO", verdict: verdict.disposition,
    payload: { proposalId: PROPOSAL_ID, reasons: verdict.reasons },
  }, now);
  if (verdict.disposition !== "auto-merge-eligible") {
    removeWorktree(repoRoot, worktreePath);
    deleteBranch(repoRoot, BRANCH);
  }

  return { verdict, proposalId: PROPOSAL_ID, worktreePath, branch: BRANCH };
}

// ── applyPanelLayout — operator sign-off → merge lineage → record baseline ───
import { readProposal } from "../control/proposal.js";
import { commitWorktree, mergeBranch } from "../control/worktree.js";
import { runEvalSuite } from "../eval/runner.js";
import { saveBaseline } from "../eval/baseline.js";

export interface ApplyPanelArgs {
  dataRoot: string; repoRoot: string; proposalId: string;
  baselinePath: string; auditorLlm: LLMPort; now: string;
}
export interface ApplyPanelResult { applied: boolean; reason: string; }

export async function applyPanelLayout(args: ApplyPanelArgs): Promise<ApplyPanelResult> {
  const { dataRoot, repoRoot, proposalId, baselinePath, auditorLlm, now } = args;
  const p = readProposal(dataRoot, proposalId);
  if (p.capabilityId !== PANEL_CAPABILITY || !p.worktreePath || !p.branch || !p.evalCaseId) {
    return { applied: false, reason: "proposal is not a panel-layout promotion" };
  }
  if (p.disposition === "applied") {
    return { applied: false, reason: "proposal was already applied" };
  }
  if (p.disposition !== "auto-merge-eligible") {
    return { applied: false, reason: `sign-off blocked (${p.disposition}): not auto-merge-eligible at proposal time` };
  }

  const wtData = join(p.worktreePath, "data");
  const cases = [loadPanelEvalCase(wtData)];
  const candidate: Baseline = { ...loadBaseline(baselinePath), [PANEL_EVAL_CASE_ID]: 1 };
  const cfg = loadControlConfig(dataRoot);

  // Re-derive the diff from the LIVE worktree so the apply-time gate's safe-class
  // check + auditor reflect the actual staged contents at sign-off (not stale propose-time metadata).
  const { diff, affectedFiles } = worktreeDiff(p.worktreePath);
  const liveProposal = { ...p, diff, affectedFiles };

  // Re-verify the gate on the live worktree; admit ONLY a clean eligible verdict.
  const verdict = await runPromotionGate({
    proposal: liveProposal, capabilityId: PANEL_CAPABILITY, cases, baseline: candidate,
    ctx: detCtx(now), auditorLlm, config: { autoMergeEnabled: cfg.autoMergeEnabled },
  });
  if (verdict.disposition !== "auto-merge-eligible") {
    return { applied: false, reason: `sign-off blocked (${verdict.disposition}): ${verdict.reasons.join("; ")}` };
  }

  commitWorktree(p.worktreePath, `panel: update layout (proposal ${p.id})`);
  mergeBranch(repoRoot, p.branch, `promote panel layout (proposal ${p.id})`);
  removeWorktree(repoRoot, p.worktreePath);
  deleteBranch(repoRoot, p.branch);
  writeProposal(dataRoot, { ...p, disposition: "applied" }); // terminal: merge is irreversible

  // Record baseline from the MERGED layout (passing-only), then ledger the promotion.
  const results = await runEvalSuite([loadPanelEvalCase(dataRoot)], detCtx(now), { tiers: ["deterministic"] });
  saveBaseline(baselinePath, results.filter((r) => r.pass));
  appendLedger(dataRoot, {
    type: "panel-promoted", detail: PANEL_CAPABILITY, autonomyLevel: "OPERATOR",
    verdict: verdict.disposition, payload: { proposalId: p.id, branch: p.branch },
  }, now);
  return { applied: true, reason: "panel layout promoted with git lineage + baseline recorded" };
}
