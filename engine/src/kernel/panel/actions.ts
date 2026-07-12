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
import { readProposal, writeProposal } from "../control/proposal.js";
import { deleteBranch, removeWorktree } from "../control/worktree.js";
import { loadControlConfig, saveControlConfig } from "../control/config.js";
import { loadWebAllowlist, saveWebAllowlist } from "../web/allowlist.js";
import { applyPanelLayout } from "./promote.js";
import { applySkill } from "../skills/promote.js";
import { type KeychainPort, MacKeychain } from "../control/keychain.js";
import { applyEngineProposal, type ApplyEngineProposalArgs, type ApplyEngineProposalResult } from "../selfrepair/apply.js";
import { readEngineProposal, writeEngineProposal } from "../selfrepair/proposal.js";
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
  "reject-proposal",
  "set-budget",
  "feedback",
  "web-enable",
  "web-disable",
  "web-allow",
  "web-remove",
]);

// set-budget bounds — a cap of 0 would starve every job, six figures is
// already far past any realistic single-operator daily usage.
const MIN_DAILY_CALL_CAP = 1;
const MAX_DAILY_CALL_CAP = 100_000;
// Daily cost cap in USD — the cap operators actually hit. 0 would deadlock the
// system; $1000/day is far past any realistic single-operator daily spend.
const MIN_DAILY_COST_CAP = 1;
const MAX_DAILY_COST_CAP = 1_000;

// web-allow bounds — 253 is the RFC 1035 max hostname length. Shape allows an
// exact hostname, a `*.suffix` wildcard, or a bare `*` (open web) — mirrors
// hostAllowed's pattern grammar (kernel/web/allowlist.ts).
const MAX_DOMAIN_LENGTH = 253;
const DOMAIN_SHAPE = /^(\*|\*\.[a-zA-Z0-9.-]+|[a-zA-Z0-9.-]+)$/;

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

        case "reject-proposal": {
          const id = actionArgs["id"];
          if (typeof id !== "string") {
            return { ok: false, detail: "reject-proposal requires args.id (string)" };
          }

          if (id.startsWith(ENGINE_PROPOSAL_ID_PREFIX)) {
            // Mirrors `janus engine reject` (engine-commands.ts): tear down the
            // worktree + branch, mark the stored (HMAC-stamped) record rejected.
            // readEngineProposal throws (tampered/unreadable id) — caught by the
            // outer try/catch below, which turns it into {ok:false, detail}.
            const kc = args.keychain ?? new MacKeychain();
            const p = readEngineProposal(id, kc);
            if (p.disposition === "applied") {
              return { ok: false, detail: "cannot reject: already applied" };
            }
            if (p.worktreePath) removeWorktree(repoRoot, p.worktreePath);
            if (p.branch) deleteBranch(repoRoot, p.branch);
            writeEngineProposal({ ...p, disposition: "rejected" }, kc);
            appendLedger({
              type: "panel-action",
              detail: `reject-proposal:${id}`,
              autonomyLevel: "OPERATOR",
            }, now);
            return { ok: true };
          }

          // Regular (panel:layout / skill:*) proposal — dismiss in place.
          // readProposal throws on a missing/invalid id — caught below.
          const proposal = readProposal(dataRoot, id);
          writeProposal(dataRoot, { ...proposal, disposition: "rejected" });
          appendLedger({
            type: "panel-action",
            detail: `reject-proposal:${id}`,
            autonomyLevel: "OPERATOR",
          }, now);
          return { ok: true };
        }

        case "set-budget": {
          // Accepts dailyCallCap and/or dailyCostCapUSD (the cost cap is the one
          // operators actually hit). Each is validated only if present; the
          // daemon reads the budget via a live thunk, so the new cap applies on
          // the next model call with no restart.
          const cfg = loadControlConfig();
          const nextBudget = { ...cfg.budget };
          const changes: string[] = [];

          const dailyCallCap = actionArgs["dailyCallCap"];
          if (dailyCallCap !== undefined) {
            if (
              typeof dailyCallCap !== "number" || !Number.isInteger(dailyCallCap) ||
              dailyCallCap < MIN_DAILY_CALL_CAP || dailyCallCap > MAX_DAILY_CALL_CAP
            ) {
              return { ok: false, detail: `dailyCallCap must be an integer in [${MIN_DAILY_CALL_CAP}, ${MAX_DAILY_CALL_CAP}]` };
            }
            nextBudget.dailyCallCap = dailyCallCap;
            changes.push(`dailyCallCap=${dailyCallCap}`);
          }

          const dailyCostCapUSD = actionArgs["dailyCostCapUSD"];
          if (dailyCostCapUSD !== undefined) {
            if (
              typeof dailyCostCapUSD !== "number" || !Number.isFinite(dailyCostCapUSD) ||
              dailyCostCapUSD < MIN_DAILY_COST_CAP || dailyCostCapUSD > MAX_DAILY_COST_CAP
            ) {
              return { ok: false, detail: `dailyCostCapUSD must be a number in [${MIN_DAILY_COST_CAP}, ${MAX_DAILY_COST_CAP}]` };
            }
            nextBudget.dailyCostCapUSD = dailyCostCapUSD;
            changes.push(`dailyCostCapUSD=$${dailyCostCapUSD}`);
          }

          if (changes.length === 0) {
            return { ok: false, detail: "set-budget requires args.dailyCallCap and/or args.dailyCostCapUSD" };
          }

          saveControlConfig({ ...cfg, budget: nextBudget });
          appendLedger({ type: "panel-action", detail: `set-budget:${changes.join(",")}`, autonomyLevel: "OPERATOR" }, now);
          return { ok: true, detail: `budget updated: ${changes.join(", ")}` };
        }

        case "web-enable": {
          const cfg = loadControlConfig();
          saveControlConfig({ ...cfg, webEnabled: true });
          appendLedger({ type: "panel-action", detail: "web-enable", autonomyLevel: "OPERATOR" }, now);
          return { ok: true, detail: "web enabled" };
        }

        case "web-disable": {
          const cfg = loadControlConfig();
          saveControlConfig({ ...cfg, webEnabled: false });
          appendLedger({ type: "panel-action", detail: "web-disable", autonomyLevel: "OPERATOR" }, now);
          return { ok: true, detail: "web disabled" };
        }

        case "web-allow": {
          const domain = actionArgs["domain"];
          if (
            typeof domain !== "string" || domain.length === 0 ||
            domain.length > MAX_DOMAIN_LENGTH || /\s/.test(domain) ||
            !DOMAIN_SHAPE.test(domain)
          ) {
            return {
              ok: false,
              detail: "web-allow requires args.domain: a hostname, *.suffix wildcard, or bare * — no spaces, <=253 chars",
            };
          }
          const current = loadWebAllowlist();
          const allow = current.allow.includes(domain) ? current.allow : [...current.allow, domain];
          saveWebAllowlist({ allow });
          appendLedger({ type: "panel-action", detail: `web-allow:${domain}`, autonomyLevel: "OPERATOR" }, now);
          return { ok: true, detail: `allowed ${domain}` };
        }

        case "web-remove": {
          const domain = actionArgs["domain"];
          if (typeof domain !== "string" || domain.length === 0) {
            return { ok: false, detail: "web-remove requires args.domain (string)" };
          }
          const current = loadWebAllowlist();
          const allow = current.allow.filter((d) => d !== domain);
          saveWebAllowlist({ allow });
          appendLedger({ type: "panel-action", detail: `web-remove:${domain}`, autonomyLevel: "OPERATOR" }, now);
          return { ok: true, detail: `removed ${domain}` };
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
