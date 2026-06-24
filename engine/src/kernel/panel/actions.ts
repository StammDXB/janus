// engine/src/kernel/panel/actions.ts
// Governed operator actions dispatched from the panel server.
// Each action is wrapped in withLock and ledgered.
import type { Realm } from "../realm.js";
import type { LLMPort } from "../model/port.js";
import { withLock } from "../control/lock.js";
import { appendLedger } from "../control/ledger.js";
import { engagePause, releasePause } from "../control/killswitch.js";
import { reflectMemory } from "../memory/reflect.js";
import { reindexMemory } from "../memory/index-db.js";
import { LlmScorer } from "../memory/scorer.js";
import { readProposal } from "../control/proposal.js";
import { applyPanelLayout } from "./promote.js";
import { applySkill } from "../skills/promote.js";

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
}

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
          engagePause(dataRoot, reason, now);
          appendLedger(dataRoot, {
            type: "panel-action",
            detail: "pause",
            autonomyLevel: "OPERATOR",
          }, now);
          return { ok: true };
        }

        case "resume": {
          releasePause(dataRoot, now);
          appendLedger(dataRoot, {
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
          appendLedger(dataRoot, {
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
          appendLedger(dataRoot, {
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
          appendLedger(dataRoot, {
            type: "panel-action",
            detail: `approve-proposal:${id}`,
            autonomyLevel: "OPERATOR",
            payload: { applied: result.applied },
          }, now);
          return { ok: result.applied, detail: result.reason };
        }

        default:
          // This branch is unreachable due to KNOWN_ACTIONS guard above,
          // but TypeScript exhaustiveness requires it.
          return { ok: false, detail: `unknown action: ${name}` };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { ok: false, detail: message };
    }
  });
}

// ── KNOWN_ACTIONS ─────────────────────────────────────────────────────────

const KNOWN_ACTIONS = new Set([
  "pause",
  "resume",
  "reflect",
  "reindex",
  "approve-proposal",
]);
