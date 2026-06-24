// engine/src/kernel/control/gate.ts
import type { EvalCase, EvalContext, Baseline } from "../eval/types.js";
import { runEvalSuite, gradeAgainstBaseline, requireCoverage } from "../eval/runner.js";
import { runAuditor, type AuditorVerdict } from "./auditor.js";
import type { LLMPort } from "../model/port.js";
import type { Proposal } from "./proposal.js";

export type GateDisposition = "auto-merge-eligible" | "must-propose" | "reject";

export interface GateConfig {
  autoMergeEnabled: boolean;
}

export interface GateVerdict {
  disposition: GateDisposition;
  admit: boolean; // true only when auto-merge actually fires (never in Wave 1)
  reasons: string[];
  evalPass: boolean;
  coverage: { covered: boolean; reason: string };
  auditor: AuditorVerdict;
  safeClass: boolean;
}

// Safe class = touches neither the immutable constitution nor engine/kernel infra
// the agent must not rewrite. An empty change is never promotable. Both infra checks
// match the location ANYWHERE in the path (engine matched as a path SEGMENT) so nested
// or absolute path shapes (packages/engine/..., /repo/engine/...) can never fail open.
export function isSafeClass(affectedFiles: string[]): boolean {
  if (affectedFiles.length === 0) return false;
  return affectedFiles.every((f) => {
    const p = f.replace(/\\/g, "/");
    if (p.includes("data/constitution/")) return false; // immutable constitution, anywhere
    if (p.split("/").includes("engine")) return false;  // engine/kernel infra segment, anywhere
    return true;
  });
}

export async function runPromotionGate(args: {
  proposal: Proposal;
  capabilityId: string;
  cases: EvalCase[];
  baseline: Baseline;
  ctx: EvalContext;
  auditorLlm: LLMPort;
  config: GateConfig;
}): Promise<GateVerdict> {
  const { proposal, capabilityId, cases, baseline, ctx, auditorLlm, config } = args;
  const reasons: string[] = [];

  // 1. Eval suite + never-downgrade.
  const results = await runEvalSuite(cases, ctx, { tiers: ["deterministic", "live"] });
  const verdict = gradeAgainstBaseline(results, baseline);
  if (!verdict.pass) {
    reasons.push(`eval gate failed (noRegression=${verdict.noRegression}, meetsQualityBar=${verdict.meetsQualityBar})`);
  }

  // 2. Coverage enforcement — the decay fix: a durable change MUST add a baselined passing case.
  const coverage = requireCoverage(capabilityId, results, baseline);
  if (!coverage.covered) reasons.push(`coverage: ${coverage.reason}`);

  // 3. Context-isolated auditor.
  const auditor = await runAuditor(auditorLlm, { intent: proposal.intent, diff: proposal.diff });
  if (auditor.verdict === "CONCERN") reasons.push(`auditor CONCERN: ${auditor.findings.join("; ")}`);

  // 4. Safe-class.
  const safeClass = isSafeClass(proposal.affectedFiles);
  if (!safeClass) reasons.push("change touches constitution/engine infra (not safe-class)");

  // 5. Disposition — fail closed.
  let disposition: GateDisposition;
  if (!verdict.pass || !coverage.covered) {
    disposition = "reject";
  } else if (auditor.verdict === "CONCERN" || !safeClass) {
    disposition = "must-propose";
  } else {
    disposition = "auto-merge-eligible";
  }

  // 6. Wave-1 posture: auto-merge never fires; eligibility is computed and reported,
  // but the ACTION routes to the proposal inbox until the owner enables it.
  const admit = disposition === "auto-merge-eligible" && config.autoMergeEnabled;
  if (disposition === "auto-merge-eligible" && !config.autoMergeEnabled) {
    reasons.push("auto-merge-eligible but auto-merge disabled (PROPOSE-only posture) — routing to proposal inbox");
  }

  return { disposition, admit, reasons, evalPass: verdict.pass, coverage, auditor, safeClass };
}
