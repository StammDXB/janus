// engine/src/kernel/agent/registry.ts
//
// AgentSessionRegistry (D8): the daemon-side guard around a live agent
// session's AgentTurnHandle. Enforces a hard concurrency cap, a wall-clock
// per-turn timeout that force-kills a wedged session, a reap() the daemon
// can call so it never wedges overnight, and a killswitch watcher that
// interrupts-then-hard-kills a live session within a grace window whenever
// `janus pause` engages mid-turn (re-checked on a poll interval, since the
// killswitch is a plain file-existence check — see control/killswitch.ts).
import { isPaused } from "../control/killswitch.js";
import { appendLedger } from "../control/ledger.js";
import type { AgentTurnHandle, AgentTurnResult } from "./port.js";

export class ConcurrencyLimitError extends Error {
  constructor(maxConcurrent: number) {
    super(`agent session registry: max concurrent sessions reached (${maxConcurrent})`);
    this.name = "ConcurrencyLimitError";
  }
}

export class AgentTurnTimeoutError extends Error {
  constructor(id: string) {
    super(`agent session "${id}" exceeded its wall-clock turn timeout`);
    this.name = "AgentTurnTimeoutError";
  }
}

export class AgentSessionKilledError extends Error {
  constructor(id: string) {
    super(`agent session "${id}" was killed: killswitch engaged`);
    this.name = "AgentSessionKilledError";
  }
}

export interface AgentSessionRegistryArgs {
  maxConcurrent?: number; // default 1 — hard cap
  turnTimeoutMs?: number; // default 15 min wall clock
  killswitchPollMs?: number; // default 500
  graceMs?: number; // default 2000: interrupt -> grace -> SIGKILL pgid
  clock?: () => string;
}

// The handle returned to callers: same shape as AgentTurnHandle, but `done`
// resolves/rejects through the registry's own governance (timeout, kill).
export type GovernedHandle = AgentTurnHandle;

const DEFAULT_MAX_CONCURRENT = 1;
const DEFAULT_TURN_TIMEOUT_MS = 15 * 60_000;
const DEFAULT_KILLSWITCH_POLL_MS = 500;
const DEFAULT_GRACE_MS = 2000;

interface Session {
  id: string;
  handle: AgentTurnHandle;
  timeoutTimer: NodeJS.Timeout;
  killswitchTimer: NodeJS.Timeout;
  graceTimer: NodeJS.Timeout | null;
  settled: boolean;
  rejectGoverned: (e: Error) => void;
}

export class AgentSessionRegistry {
  private readonly maxConcurrent: number;
  private readonly turnTimeoutMs: number;
  private readonly killswitchPollMs: number;
  private readonly graceMs: number;
  private readonly clock: () => string;
  private readonly sessions = new Map<string, Session>();

  constructor(args: AgentSessionRegistryArgs = {}) {
    this.maxConcurrent = args.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
    this.turnTimeoutMs = args.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.killswitchPollMs = args.killswitchPollMs ?? DEFAULT_KILLSWITCH_POLL_MS;
    this.graceMs = args.graceMs ?? DEFAULT_GRACE_MS;
    this.clock = args.clock ?? (() => new Date().toISOString());
  }

  register(id: string, handle: AgentTurnHandle): GovernedHandle {
    if (this.sessions.size >= this.maxConcurrent) {
      throw new ConcurrencyLimitError(this.maxConcurrent);
    }

    const cleanup = (): void => {
      const session = this.sessions.get(id);
      if (!session) return;
      session.settled = true;
      clearTimeout(session.timeoutTimer);
      clearInterval(session.killswitchTimer);
      if (session.graceTimer) clearTimeout(session.graceTimer);
      this.sessions.delete(id);
    };

    let rejectGoverned!: (e: Error) => void;
    const governedDone = new Promise<AgentTurnResult>((resolveP, rejectP) => {
      rejectGoverned = rejectP;
      handle.done.then(
        (r) => {
          if (this.sessions.get(id)?.settled) return;
          cleanup();
          resolveP(r);
        },
        (e: unknown) => {
          if (this.sessions.get(id)?.settled) return;
          cleanup();
          rejectP(e instanceof Error ? e : new Error(String(e)));
        },
      );
    });

    const timeoutTimer = setTimeout(() => {
      const session = this.sessions.get(id);
      if (!session || session.settled) return;
      cleanup();
      handle.kill();
      rejectGoverned(new AgentTurnTimeoutError(id));
    }, this.turnTimeoutMs);

    const killswitchTimer = setInterval(() => {
      const session = this.sessions.get(id);
      if (!session || session.settled || session.graceTimer || !isPaused()) return;
      void handle.interrupt();
      session.graceTimer = setTimeout(() => {
        if (session.settled) return;
        cleanup();
        handle.kill();
        appendLedger(
          { type: "agent-session-killed", detail: `killswitch: ${id}`, payload: { jobId: id, reason: "killswitch" } },
          this.clock(),
        );
        rejectGoverned(new AgentSessionKilledError(id));
      }, this.graceMs);
    }, this.killswitchPollMs);

    this.sessions.set(id, {
      id,
      handle,
      timeoutTimer,
      killswitchTimer,
      graceTimer: null,
      settled: false,
      rejectGoverned,
    });

    return { ...handle, done: governedDone };
  }

  live(): string[] {
    return [...this.sessions.keys()];
  }

  // Force-kills and force-resolves every currently registered session,
  // returning the ids that were wedged. Called by the daemon so a stuck
  // session can never wedge it overnight.
  reap(): string[] {
    const ids = [...this.sessions.keys()];
    for (const id of ids) {
      const session = this.sessions.get(id);
      if (!session || session.settled) continue;
      session.settled = true;
      clearTimeout(session.timeoutTimer);
      clearInterval(session.killswitchTimer);
      if (session.graceTimer) clearTimeout(session.graceTimer);
      session.handle.kill();
      session.rejectGoverned(new AgentTurnTimeoutError(id));
      this.sessions.delete(id);
    }
    return ids;
  }
}

// A PROCESS-GLOBAL shared registry so the concurrency cap is enforced across ALL
// callers, not per-call-site. The bug this closes: agent.run and `janus do` each
// did `new AgentSessionRegistry()`, so maxConcurrent=1 was per-instance —
// nothing stopped many sessions running at once. In the long-lived daemon that
// let chat spawn 4 concurrent hands sessions that piled up, wedged the machine,
// and froze the cockpit. One shared registry makes the cap real: a second
// concurrent session is refused with ConcurrencyLimitError rather than spawned.
let sharedRegistry: AgentSessionRegistry | null = null;
export function sharedAgentRegistry(): AgentSessionRegistry {
  return (sharedRegistry ??= new AgentSessionRegistry());
}
