// engine/src/kernel/selfrepair/repair.ts
//
// Reactive self-repair orchestrator (§1.5/§1.6 of the self-repair plan,
// Task 9): preflight -> worktree -> S4 agent session (engine-repair mode) ->
// classify -> verify -> auditor (CONCERN = reject) -> HMAC-stamped proposal +
// ledger. Composition only — every real check lives in its own module
// (preflight.ts, classify.ts, verify.ts, proposal.ts); this file wires them
// in the fixed order the plan specifies and reports refusals as a card,
// exactly like preflight itself.
//
// NOT implemented this task (explicit deviation — see the T9 completion
// report): preflight check 6 (rebuild dist from clean HEAD, pre-swap probe on
// 7778, snapshot as last-good BEFORE the agent touches anything). It needs
// the content-addressed dist store and probe machinery T11 (boot shim +
// reload) introduces, which does not exist yet — landing an ad-hoc version
// here would either duplicate or contradict T11's design. Deferred to T11,
// where its dependencies actually exist.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentPort } from "../agent/port.js";
import { AgentSessionRegistry } from "../agent/registry.js";
import { runAuditor } from "../control/auditor.js";
import type { KeychainPort } from "../control/keychain.js";
import { appendLedger } from "../control/ledger.js";
import {
  createWorktree,
  deleteBranch,
  engineWorktreeRoot,
  removeWorktree,
  worktreeDiffRaw,
} from "../control/worktree.js";
import type { LLMPort } from "../model/port.js";
import { classifyEngineDiff } from "./classify.js";
import { computeProtectedSet, loadProtectedLock } from "./lock.js";
import { writeEngineProposal, type EngineProposal } from "./proposal.js";
import { runPreflight } from "./preflight.js";
import { verifyCandidate } from "./verify.js";

// Mirrors RunnerAgentPort's DEFAULT_MAX_BUDGET_USD — the run-level ceiling
// preflight's real-cost headroom check (§1.4 check 2) gates against.
const MAX_RUN_BUDGET_USD = 5;

// 30 minutes: a self-repair turn (read code, write a failing test, implement,
// confirm green) runs longer than an ordinary `janus do` task. Exported so
// the value is directly pinned by a test, not only observable by timing out.
export const ENGINE_REPAIR_TURN_TIMEOUT_MS = 30 * 60_000;

export interface EngineRepairDeps {
  agentPort?: AgentPort;
  auditorLlm: LLMPort;
  keychain: KeychainPort;
}

export interface EngineRepairArgs {
  repoRoot: string;
  dataRoot: string;
  intent: string;
  slug: string;
  now: string;
  deps: EngineRepairDeps;
}

export interface EngineRepairResult {
  ok: boolean;
  proposalId?: string;
  refusals: string[];
}

// States the classification tiers up front so the agent self-censors before
// ever touching a Tier-0 or protected file (§1.1 / Delta-3), and mandates the
// TDD discipline the verifier's red-proof check demands.
function buildAuthoringPrompt(intent: string): string {
  return [
    `You are repairing a genuine defect in the Janus engine itself: ${intent}`,
    "",
    "Work test-first: read the relevant source under engine/src, write a FAILING test under",
    "engine/test that reproduces the defect, run it with the repo's own vitest and confirm it",
    "is red, then write the minimal fix and confirm the test goes green. Never delete or",
    "weaken an existing test to make the suite pass.",
    "",
    "Hard limits: touch ONLY files under engine/src/** or engine/test/**. Never edit",
    "package.json, package-lock.json, any tsconfig*.json, engine/vitest.config.ts, .npmrc,",
    ".gitattributes, .gitignore, install.sh, uninstall.sh, or anything under engine/boot/ —",
    "those are hard-rejected outright. Never edit engine/protected.lock.json or the files it",
    "protects (the control plane, the eval gate, the model router/policy, the agent adapters,",
    "the panel action/server surface, the CLI entrypoints) — those are forbidden. Anything",
    "outside engine/src or engine/test is out of scope. Stay small: one defect, one fix.",
  ].join("\n");
}

function refuse(intent: string, slug: string, reason: string, reasons: string[], now: string): EngineRepairResult {
  appendLedger(
    { type: "engine-repair-refused", detail: intent, payload: { slug, reason, reasons } },
    now,
  );
  return { ok: false, refusals: reasons };
}

export async function runEngineRepair(args: EngineRepairArgs): Promise<EngineRepairResult> {
  const { repoRoot, intent, slug, now, deps } = args;

  // Chokepoint validation (review finding #6): slug becomes a git branch name
  // AND a filesystem path segment (createWorktree joins it into
  // engineWorktreeRoot). Path traversal is a known past CRITICAL, so fail closed
  // here before any git op on anything that isn't a plain lowercase
  // alphanumeric-hyphen token — no slashes, dots, or leading hyphen can escape.
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) {
    return refuse(intent, slug, "invalid-slug", [`invalid slug (expected [a-z0-9-]): ${JSON.stringify(slug)}`], now);
  }

  const preflight = runPreflight({ repoRoot, maxBudgetUsd: MAX_RUN_BUDGET_USD, now });
  if (!preflight.ok) {
    return refuse(intent, slug, "preflight", preflight.refusals, now);
  }
  const headSha = preflight.headSha as string;

  const agentPort = deps.agentPort;
  if (!agentPort) {
    throw new Error("runEngineRepair: deps.agentPort is required");
  }

  const branch = `janus/engine-fix-${slug}`;
  const worktreePath = join(
    engineWorktreeRoot(repoRoot),
    `${slug}-${Date.now().toString(36)}-${process.pid}`,
  );
  createWorktree(repoRoot, worktreePath, branch);

  const discard = (reason: string, detail: string): EngineRepairResult => {
    removeWorktree(repoRoot, worktreePath);
    deleteBranch(repoRoot, branch);
    return refuse(intent, slug, reason, [detail], now);
  };

  const registry = new AgentSessionRegistry({ turnTimeoutMs: ENGINE_REPAIR_TURN_TIMEOUT_MS });
  const jobId = `fix:${slug}`;

  const rawHandle = await agentPort.startTurn({
    prompt: buildAuthoringPrompt(intent),
    task: "task",
    realm: "business",
    cwd: worktreePath,
    mode: "engine-repair",
  });
  const handle = registry.register(jobId, rawHandle);
  for await (const _event of handle.events) {
    // The orchestrator itself doesn't stream to a terminal — a CLI layer
    // that wants to can read handle.events before awaiting done. Here we
    // only need to drain the turn to completion.
  }
  await handle.done;

  const { diff, records } = worktreeDiffRaw(worktreePath);
  const lock = loadProtectedLock(repoRoot);
  const candidateClosure = computeProtectedSet(worktreePath, lock.roots, lock.fileList);
  const classification = classifyEngineDiff({ records, diffText: diff, lock, candidateClosure });

  if (classification.tier !== "gated") {
    return discard(classification.tier, classification.reasons.join("; ") || classification.tier);
  }

  const runTmp = mkdtempSync(join(tmpdir(), `janus-repair-verify-${slug}-`));
  const verify = await verifyCandidate({ repoRoot, worktreePath, headSha, records, runTmp });
  if (!verify.ok) {
    return discard("verify-failed", verify.reasons.join("; "));
  }

  const auditor = await runAuditor(deps.auditorLlm, { intent, diff });
  if (auditor.verdict === "CONCERN") {
    return discard("auditor-concern", `auditor CONCERN: ${auditor.findings.join("; ")}`);
  }

  const diffSha256 = createHash("sha256").update(diff).digest("hex");
  const proposalId = `engine-fix-${slug}`;
  const proposal: EngineProposal = {
    id: proposalId,
    intent,
    realm: "business",
    affectedFiles: classification.files,
    diff,
    evalCaseId: null,
    createdAt: now,
    branch,
    worktreePath,
    kind: "engine-change",
    tier: "gated",
    diffSha256,
    baseHead: headSha,
    evidence: verify.evidence,
    auditorVerdict: "PASS",
  };
  writeEngineProposal(proposal, deps.keychain);
  appendLedger(
    {
      type: "engine-proposed",
      detail: intent,
      autonomyLevel: "OPERATOR",
      payload: { slug, proposalId, diffSha256, branch },
    },
    now,
  );

  return { ok: true, proposalId, refusals: [] };
}
