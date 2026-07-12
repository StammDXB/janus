// engine/src/kernel/control/governed-port.ts
import type { CompleteRequest, CompleteResult, LLMPort } from "../model/port.js";
import { assertNotPaused } from "./killswitch.js";
import {
  BudgetExceededError, checkBudget, dayKey, estimateTokens, loadDailySpend, recordSpend,
  type BudgetConfig,
} from "./budget.js";
import { appendLedger } from "./ledger.js";

export interface GovernedPortArgs {
  inner: LLMPort;
  // A snapshot OR a thunk read fresh on every call. A long-lived daemon that
  // snapshots the budget at startup can never honor a cockpit budget edit until
  // it restarts (the exact "set-budget is a lie" bug). Passing a thunk — e.g.
  // `() => loadControlConfig().budget` — makes an edited cap apply on the very
  // next model call, no restart. A plain value stays valid for one-shot CLIs.
  config: BudgetConfig | (() => BudgetConfig);
  clock: () => string; // injected ISO-now thunk — keeps the kernel free of Date.now()
  jobId: string;
}

// The single control-plane chokepoint: every model call passes through here.
// Order: killswitch (hard abort) → budget pre-check (fail safe) → delegate →
// meter tokens → append a model-call ledger entry.
// No dataRoot: killswitch/budget/ledger all resolve the control home from
// control/paths.ts on their own (see s3-vault). A dataRoot param here would be
// a dead/ignored field — exactly the landmine that plan calls out.
export function makeGovernedPort(args: GovernedPortArgs): LLMPort {
  const { inner, config, clock, jobId } = args;
  let jobCalls = 0;

  return {
    async complete(req: CompleteRequest): Promise<CompleteResult> {
      const now = clock();

      // 1. Killswitch — hard abort BEFORE any spend.
      assertNotPaused();

      // 2. Budget — fail safe: refuse rather than overspend. Resolve the config
      // fresh each call when a thunk was passed, so a cockpit budget edit takes
      // effect on the next call without a daemon restart.
      const day = dayKey(now);
      const cfg = typeof config === "function" ? config() : config;
      const check = checkBudget(cfg, loadDailySpend(day), jobCalls);
      if (!check.allowed) {
        appendLedger(
          { type: "spend-cap-hit", detail: check.reason, autonomyLevel: "AUTO", payload: { jobId, jobCalls } },
          now,
        );
        throw new BudgetExceededError(check.reason);
      }

      // 3. Delegate to the wrapped port.
      const res = await inner.complete(req);

      // 4. Meter + ledger. Real SDK usage wins when the inner port reports it;
      // chars/4 (estimateTokens) is demoted to a fallback for adapters (Fake,
      // future providers) that don't carry billed usage.
      jobCalls += 1;
      const metered = res.usage ? "real" : "estimated";
      const tokens = res.usage
        ? res.usage.inputTokens + res.usage.outputTokens
        : estimateTokens(req.system + req.messages.map((m) => m.content).join("\n"), res.text);
      const costUSD = res.costUSD ?? 0;
      const spent = recordSpend(day, tokens, costUSD);
      appendLedger(
        {
          type: "model-call",
          detail: `${res.model} (${tokens} tokens, ${metered})`,
          autonomyLevel: "AUTO",
          payload: { jobId, jobCalls, model: res.model, tokens, costUSD, metered, dailyCalls: spent.calls, task: req.task ?? "(undeclared)" },
        },
        now,
      );
      return res;
    },
  };
}
