// engine/src/kernel/control/governed-agent-port.ts
//
// D4's in-process analogue of makeGovernedPort (governed-port.ts), but for
// AgentPort. startTurn pre-checks — in order — the realm wall (agent
// sessions transit cloud; personal realm fails closed), the killswitch, the
// budget, and the scoped work dir (D7) — ALL before inner.startTurn is ever
// called, so a rejected pre-check never spawns a runner. On turn-done it
// meters spend (recordSpend) and appends an `agent-turn` ledger entry.
//
// The resolved model string is not carried on AgentTurnArgs or
// AgentTurnResult (model resolution happens one layer down, inside
// RunnerAgentPort, and only surfaces back up as the `model` field of the
// `session-start` AgentEvent). So this wrapper taps the event stream as it
// passes through — transparently forwarding every event to the caller —
// purely to capture that model string for the eventual ledger entry.
import type { AgentEvent, AgentPort, AgentTurnArgs, AgentTurnHandle, AgentTurnResult } from "../agent/port.js";
import { PersonalRealmCloudWallError } from "../model/realm-guard.js";
import { validateWorkDir } from "./agent-guard.js";
import { BudgetExceededError, checkBudget, dayKey, loadDailySpend, recordSpend, type BudgetConfig } from "./budget.js";
import { assertNotPaused } from "./killswitch.js";
import { appendLedger } from "./ledger.js";

export interface GovernedAgentPortArgs {
  inner: AgentPort;
  config: BudgetConfig;
  clock: () => string; // injected ISO-now thunk — keeps the kernel free of Date.now()
  jobId: string;
}

const UNKNOWN_MODEL = "(unresolved)";

/** Wraps an AgentEvent stream, forwarding every event unchanged while
 *  recording the model from the first `session-start` event into `capture`. */
async function* tapEvents(
  events: AsyncIterable<AgentEvent>,
  capture: { model: string },
): AsyncGenerator<AgentEvent> {
  for await (const event of events) {
    if (event.kind === "session-start") capture.model = event.model;
    yield event;
  }
}

export function makeGovernedAgentPort(args: GovernedAgentPortArgs): AgentPort {
  const { inner, config, clock, jobId } = args;
  let jobCalls = 0;

  return {
    async startTurn(turnArgs: AgentTurnArgs): Promise<AgentTurnHandle> {
      const now = clock();

      // 1. Realm wall — agent sessions transit cloud; personal realm fails closed.
      if (turnArgs.realm === "personal") {
        throw new PersonalRealmCloudWallError();
      }

      // 2. Killswitch — hard abort BEFORE any spawn.
      assertNotPaused();

      // 3. Budget pre-check — fail safe: refuse rather than overspend.
      const day = dayKey(now);
      const check = checkBudget(config, loadDailySpend(day), jobCalls);
      if (!check.allowed) {
        appendLedger(
          { type: "spend-cap-hit", detail: check.reason, autonomyLevel: "AUTO", payload: { jobId, jobCalls } },
          now,
        );
        throw new BudgetExceededError(check.reason);
      }

      // 4. Scoped work dir (D7) — fail closed before any spawn.
      const resolvedCwd = validateWorkDir(turnArgs.cwd);

      // 5. Delegate to the wrapped port.
      const handle = await inner.startTurn({ ...turnArgs, cwd: resolvedCwd });
      jobCalls += 1;

      const capture = { model: UNKNOWN_MODEL };
      const events = tapEvents(handle.events, capture);

      const meteredDone: Promise<AgentTurnResult> = handle.done.then((result) => {
        const tokens = result.usage ? result.usage.inputTokens + result.usage.outputTokens : 0;
        const costUSD = result.costUSD ?? 0;
        recordSpend(day, tokens, costUSD);
        appendLedger(
          {
            type: "agent-turn",
            detail: `${result.sessionId} (${result.numTurns} turns)`,
            autonomyLevel: "AUTO",
            payload: {
              jobId,
              task: turnArgs.task,
              model: capture.model,
              numTurns: result.numTurns,
              costUSD,
              permissionDenialCount: result.permissionDenialCount,
            },
          },
          clock(),
        );
        return result;
      });

      return { ...handle, events, done: meteredDone };
    },
  };
}
