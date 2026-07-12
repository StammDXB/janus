// engine/src/kernel/panel/actions.ts
// Governed operator actions dispatched from the panel server.
// Each action is wrapped in withLock and ledgered.
import type { Realm } from "../realm.js";
import type { LLMPort } from "../model/port.js";
import { withLock } from "../control/lock.js";
import { appendLedger } from "../control/ledger.js";
import { engagePause, releasePause, KillswitchEngagedError } from "../control/killswitch.js";
import { BudgetExceededError } from "../control/budget.js";
import { reflectMemory } from "../memory/reflect.js";
import { reindexMemory } from "../memory/index-db.js";
import { LlmScorer } from "../memory/scorer.js";
import { readProposal } from "../control/proposal.js";
import { applyPanelLayout } from "./promote.js";
import { applySkill } from "../skills/promote.js";
import { type KeychainPort, MacKeychain } from "../control/keychain.js";
import { applyEngineProposal, type ApplyEngineProposalArgs, type ApplyEngineProposalResult } from "../selfrepair/apply.js";
import { recordSurfaced } from "../anticipation/events.js";
import { recordApprovalOutcome, recordManualOutcome } from "../usermodel/outcome.js";
import { learnFromFeedback } from "../usermodel/feedback.js";

// ── KNOWN_ACTIONS ─────────────────────────────────────────────────────────

export const KNOWN_ACTIONS = new Set([
  "pause",
  "resume",
  "reflect",
  "reindex",
  "approve-proposal",
  "feedback",
]);

// ── Types ──────────────────────────────────────────────────────────────────

export interface RunPanelActionArgs {
  dataRoot: string;
  realm: Realm;
  repoRoot: string;
  baselinePath: string;
  name: string;
  args: Record<string, unknown>;
  now: string;
  llm: LLMPort;
  auditorLlm: LLMPort;
  // Engine self-repair seams (Task 12). Both optional: production wiring
  // defaults to the real macOS Keychain and the real applyEngineProposal;
  // tests inject an InMemoryKeychain / a fake apply function so a panel-action
  // routing test never has to run the real sandboxed verify + git merge.
  keychain?: KeychainPort;
  applyEngineProposalFn?: (args: ApplyEngineProposalArgs) => Promise<ApplyEngineProposalResult>;
}

// Engine proposal ids are minted as `engine-fix-<slug>` (selfrepair/repair.ts);
// routing on this prefix keeps the skill/panel-layout store (control/proposal.ts)
// and the engine store (selfrepair/proposal.ts) fully separate, per Delta 0.5.
const ENGINE_PROPOSAL_ID_PREFIX = "engine-";

export interface ActionResult {
  ok: boolean;
  detail?: string;
}

// ── runPanelAction ─────────────────────────────────────────────────────────

export async function runPanelAction(args: RunPanelActionArgs): Promise<ActionResult> {
  const { dataRoot, realm, repoRoot, baselinePath, name, now, llm, auditorLlm } = args;
  const actionArgs = args.args ?? {};

  // Unknown action — fast-path return, no lock, no ledger.
  if (!KNOWN_ACTIONS.has(name)) {
    return { ok: false, detail: `unknown action: ${name}` };
  }

  return withLock(dataRoot, "panel:action", now, async () => {
    try {
      switch (name) {
        case "pause": {
          const reason = typeof actionArgs["reason"] === "string"
            ? actionArgs["reason"]
            : "panel pause";
          engagePause(reason, now);
          appendLedger({
            type: "panel-action",
            detail: "pause",
            autonomyLevel: "OPERATOR",
          }, now);
          return { ok: true };
        }

        case "resume": {
          releasePause(now);
          appendLedger({
            type: "panel-action",
            detail: "resume",
            autonomyLevel: "OPERATOR",
          }, now);
          return { ok: true };
        }

        case "reflect": {
          const result = await reflectMemory({
            dataRoot,
            realm,
            llm,
            now,
            scorer: new LlmScorer(llm),
          });
          appendLedger({
            type: "panel-action",
            detail: "reflect",
            autonomyLevel: "AUTO",
            payload: { distilled: result.distilled, pruned: result.pruned },
          }, now);
          return {
            ok: true,
            detail: `distilled:${result.distilled} pruned:${result.pruned}`,
          };
        }

        case "reindex": {
          reindexMemory(dataRoot);
          appendLedger({
            type: "panel-action",
            detail: "reindex",
            autonomyLevel: "AUTO",
          }, now);
          return { ok: true };
        }

        case "approve-proposal": {
          const id = actionArgs["id"];
          if (typeof id !== "string") {
            return { ok: false, detail: "approve-proposal requires args.id (string)" };
          }

          if (id.startsWith(ENGINE_PROPOSAL_ID_PREFIX)) {
            const diffSha256 = actionArgs["diffSha256"];
            if (typeof diffSha256 !== "string") {
              return { ok: false, detail: "approve-proposal for an engine change requires args.diffSha256 (string) — the hash shown on the card" };
            }
            const apply = args.applyEngineProposalFn ?? applyEngineProposal;
            const engineResult = await apply({
              repoRoot, dataRoot, proposalId: id, diffSha256, now,
              deps: { auditorLlm, keychain: args.keychain ?? new MacKeychain() },
            });
            appendLedger({
              type: "panel-action",
              detail: `approve-proposal:${id}`,
              autonomyLevel: "OPERATOR",
              payload: { applied: engineResult.applied },
            }, now);
            return { ok: engineResult.applied, detail: engineResult.reason };
          }

          // Read proposal to determine type (panel:layout vs skill:*)
          const proposal = readProposal(dataRoot, id);
          const capabilityId = proposal.capabilityId ?? "";
          let result: { applied: boolean; reason: string };
          if (capabilityId === "panel:layout") {
            result = await applyPanelLayout({
              dataRoot, repoRoot, proposalId: id, baselinePath, auditorLlm, now,
            });
          } else {
            result = await applySkill({
              dataRoot, repoRoot, proposalId: id, baselinePath, auditorLlm, now,
            });
          }
          appendLedger({
            type: "panel-action",
            detail: `approve-proposal:${id}`,
            autonomyLevel: "OPERATOR",
            payload: { applied: result.applied },
          }, now);
          return { ok: result.applied, detail: result.reason };
        }

        case "feedback": {
          const up = actionArgs["up"] === true;
          const why = typeof actionArgs["why"] === "string" ? actionArgs["why"] : "";
          const outboxId = typeof actionArgs["outboxId"] === "string" ? actionArgs["outboxId"] : undefined;

          // Step 1 (FIRST): governed nuance-learning — may throw KillswitchEngagedError /
          // BudgetExceededError. Run BEFORE any write so a control-plane abort leaves
          // zero half-recorded state. recordOutcome=false because we record it precisely below.
          if (why) {
            await learnFromFeedback({ llm, dataRoot, realm, up, why, context: "", now, recordOutcome: false });
          }

          // Step 2: record outcome exactly once (after the governed call succeeds).
          if (up && outboxId) {
            recordApprovalOutcome(dataRoot, realm, outboxId, now);
          } else {
            recordManualOutcome(dataRoot, realm, {
              ready: up,
              verdict: up ? "accepted" : (why ? "edited" : "ignored"),
            }, now);
          }

          // Step 3: record surfaced engagement and ledger entry.
          recordSurfaced(dataRoot, { realm, welcome: up }, now);

          appendLedger({
            type: "panel-action",
            detail: `feedback:${up ? "up" : "down"}`,
            autonomyLevel: "OPERATOR",
          }, now);

          return { ok: true };
        }

        default:
          // This branch is unreachable due to KNOWN_ACTIONS guard above,
          // but TypeScript exhaustiveness requires it.
          return { ok: false, detail: `unknown action: ${name}` };
      }
    } catch (err) {
      // Control-plane errors must propagate — never swallow a killswitch or budget trip.
      if (err instanceof KillswitchEngagedError || err instanceof BudgetExceededError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, detail: message };
    }
  });
}
