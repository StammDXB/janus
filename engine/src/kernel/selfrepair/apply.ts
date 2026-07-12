// engine/src/kernel/selfrepair/apply.ts
//
// Apply-time re-derivation (§1.2/§1.5 of the self-repair plan, Task 10): the
// first human-override merge path in Janus's history. The stored
// EngineProposal JSON is display-only — every input to the merge decision is
// recomputed from the LIVE worktree here: the diff, its sha256, the
// classification tier (against the closure computed fresh from the
// worktree), the sandboxed verify, and the auditor verdict. A stale or
// tampered proposal record can never smuggle a merge past this function; the
// operator's confirmed `diffSha256` must match what the worktree actually
// contains right now, or nothing merges.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runAuditor } from "../control/auditor.js";
import type { KeychainPort } from "../control/keychain.js";
import { appendLedger } from "../control/ledger.js";
import { commitWorktree, deleteBranch, mergeBranch, removeWorktree, worktreeDiffRaw } from "../control/worktree.js";
import type { LLMPort } from "../model/port.js";
import { classifyEngineDiff } from "./classify.js";
import { computeProtectedSet, loadProtectedLock } from "./lock.js";
import { readEngineProposal, writeEngineProposal } from "./proposal.js";
import { verifyCandidate } from "./verify.js";

export interface ApplyEngineProposalDeps {
  auditorLlm: LLMPort;
  keychain: KeychainPort;
  // Test seam only — production always uses the real sandboxed verifyCandidate.
  verify?: typeof verifyCandidate;
}

export interface ApplyEngineProposalArgs {
  repoRoot: string;
  dataRoot: string;
  proposalId: string;
  diffSha256: string;
  now: string;
  deps: ApplyEngineProposalDeps;
}

export interface ApplyEngineProposalResult {
  applied: boolean;
  reason: string;
  mergeSha?: string;
}

// Mirrors control/worktree.ts's own git() helper: -c core.hooksPath=/dev/null
// so no repo hook can fire from this merge, matching every other self-repair
// git invocation (T1).
function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], { stdio: "pipe" }).toString();
}

function refuse(reason: string): ApplyEngineProposalResult {
  return { applied: false, reason };
}

export async function applyEngineProposal(args: ApplyEngineProposalArgs): Promise<ApplyEngineProposalResult> {
  const { repoRoot, proposalId, diffSha256, now, deps } = args;

  // Fail-closed read: a missing/tampered proposal throws (EngineProposalTamperedError)
  // before any of the checks below ever run — never merge off unverified data.
  const proposal = readEngineProposal(proposalId, deps.keychain);

  if (proposal.disposition === "applied") {
    return refuse("already applied");
  }
  if (proposal.disposition === "rejected") {
    return refuse("proposal was rejected — cannot apply");
  }
  if (!proposal.worktreePath || !proposal.branch) {
    return refuse("proposal is missing worktree/branch metadata");
  }

  // Re-derive everything from the LIVE worktree: the stored proposal.diff /
  // proposal.diffSha256 are propose-time snapshots and are never trusted here.
  const { diff, records } = worktreeDiffRaw(proposal.worktreePath);
  const liveDiffSha256 = createHash("sha256").update(diff).digest("hex");
  if (liveDiffSha256 !== diffSha256) {
    return refuse(
      "diff hash mismatch — the live worktree has changed since this hash was shown; review the current diff and re-approve",
    );
  }

  const lock = loadProtectedLock(repoRoot);
  const candidateClosure = computeProtectedSet(proposal.worktreePath, lock.roots, lock.fileList);
  const classification = classifyEngineDiff({ records, diffText: diff, lock, candidateClosure });
  if (classification.tier !== "gated") {
    return refuse(
      `re-classification blocked (${classification.tier}): ${classification.reasons.join("; ") || classification.tier}`,
    );
  }

  const runTmp = mkdtempSync(join(tmpdir(), `janus-repair-apply-${proposal.id}-`));
  const doVerify = deps.verify ?? verifyCandidate;
  const verify = await doVerify({
    repoRoot,
    worktreePath: proposal.worktreePath,
    headSha: proposal.baseHead,
    records,
    runTmp,
  });
  if (!verify.ok) {
    return refuse(`re-verify failed: ${verify.reasons.join("; ")}`);
  }

  const auditor = await runAuditor(deps.auditorLlm, { intent: proposal.intent, diff });
  if (auditor.verdict === "CONCERN") {
    return refuse(`re-audit CONCERN: ${auditor.findings.join("; ")}`);
  }

  // TOCTOU close (review finding #2): verifyCandidate above runs for >60s. The
  // diff hash was pinned at line 78, but the bytes actually committed below are
  // whatever the worktree holds NOW — the one merge input never re-derived after
  // the operator's check. Re-hash the live diff immediately before the commit
  // and refuse if a single byte moved during the verify window (e.g. a detached
  // writer that survived the session kill). Everything classify/verify/audit
  // inspected was `diff`; only bytes matching `liveDiffSha256` may merge.
  const postVerify = worktreeDiffRaw(proposal.worktreePath);
  const postVerifySha256 = createHash("sha256").update(postVerify.diff).digest("hex");
  if (postVerifySha256 !== liveDiffSha256) {
    return refuse(
      "worktree changed during verification — the diff no longer matches the verified/approved hash; re-approve the current diff",
    );
  }

  const lineageMessage = `engine fix: ${proposal.intent} (proposal ${proposal.id})`;
  commitWorktree(proposal.worktreePath, lineageMessage);
  mergeBranch(repoRoot, proposal.branch, lineageMessage);
  const mergeSha = git(repoRoot, ["rev-parse", "HEAD"]).trim();

  removeWorktree(repoRoot, proposal.worktreePath);
  deleteBranch(repoRoot, proposal.branch);

  // Terminal: merge is irreversible via this store — mark applied so a
  // re-apply (accidental double-click, retried CLI call) is refused above.
  writeEngineProposal({ ...proposal, disposition: "applied" }, deps.keychain);

  appendLedger(
    {
      type: "engine-approved",
      detail: proposal.intent,
      autonomyLevel: "OPERATOR",
      payload: { proposalId: proposal.id, diffSha256: liveDiffSha256, branch: proposal.branch, mergeSha },
    },
    now,
  );

  return { applied: true, reason: "merged with git lineage", mergeSha };
}
