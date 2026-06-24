import { BudgetExceededError } from "./budget.js";
import { KillswitchEngagedError } from "./killswitch.js";

export type DegradedMode = "queue-retry" | "defer" | "refuse" | "ok";
export type ActionClass = "AUTO" | "GATED";

export interface DegradedDecision {
  mode: DegradedMode;
  reason: string;
  autonomyEscalation: false; // invariant: degraded mode NEVER raises autonomy
}

// Map a failure + the action's class to a fail-safe response. AUTO work may
// queue-and-retry; GATED actions defer for the operator or refuse. Read-only
// paths (no model call) never reach here, so memory browsing stays available.
export function classifyDegraded(err: unknown, actionClass: ActionClass): DegradedDecision {
  if (err instanceof KillswitchEngagedError) {
    return { mode: "refuse", reason: `killswitch engaged: ${err.message}`, autonomyEscalation: false };
  }
  if (err instanceof BudgetExceededError) {
    return actionClass === "AUTO"
      ? { mode: "queue-retry", reason: "budget cap — AUTO job queued for retry", autonomyEscalation: false }
      : { mode: "defer", reason: "budget cap — GATED action deferred for operator", autonomyEscalation: false };
  }
  return actionClass === "AUTO"
    ? { mode: "queue-retry", reason: "provider unavailable — AUTO job queued for retry", autonomyEscalation: false }
    : { mode: "defer", reason: "provider unavailable — GATED action deferred", autonomyEscalation: false };
}
