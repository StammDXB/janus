// engine/test/agent-registry.test.ts
// TDD: written before registry.ts exists.
//
// Proves AgentSessionRegistry (D8): a hard concurrency cap, a wall-clock
// per-turn timeout that hard-kills a wedged session, a reaper for the daemon,
// and a killswitch watcher that interrupts-then-kills a live session within
// its grace window and ledgers the kill.
import { describe, expect, it, vi } from "vitest";
import type { AgentTurnHandle, AgentTurnResult } from "../src/kernel/agent/port.js";
import {
  AgentSessionKilledError,
  AgentSessionRegistry,
  AgentTurnTimeoutError,
  ConcurrencyLimitError,
} from "../src/kernel/agent/registry.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";

const NOW = "2026-07-12T10:00:00Z";

interface FakeHandle {
  handle: AgentTurnHandle;
  interrupt: ReturnType<typeof vi.fn>;
  kill: ReturnType<typeof vi.fn>;
  resolve: (r: AgentTurnResult) => void;
  reject: (e: Error) => void;
}

function makeFakeHandle(): FakeHandle {
  let resolveFn!: (r: AgentTurnResult) => void;
  let rejectFn!: (e: Error) => void;
  const done = new Promise<AgentTurnResult>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  const interrupt = vi.fn(async () => {});
  const kill = vi.fn(() => {});
  const handle: AgentTurnHandle = {
    events: { [Symbol.asyncIterator]: async function* () {} },
    interrupt,
    kill,
    done,
  };
  return { handle, interrupt, kill, resolve: resolveFn, reject: rejectFn };
}

const FAKE_RESULT: AgentTurnResult = {
  text: "ok",
  stopReason: "end_turn",
  sessionId: "s1",
  numTurns: 1,
  permissionDenialCount: 0,
};

describe("agent/registry.ts — AgentSessionRegistry", () => {
  it("throws ConcurrencyLimitError on a second register while one session is live", () => {
    const registry = new AgentSessionRegistry({ clock: () => NOW });
    const first = makeFakeHandle();
    registry.register("job-1", first.handle);

    const second = makeFakeHandle();
    expect(() => registry.register("job-2", second.handle)).toThrow(ConcurrencyLimitError);
  });

  it("kills and rejects AgentTurnTimeoutError when done never resolves within turnTimeoutMs", async () => {
    const registry = new AgentSessionRegistry({
      turnTimeoutMs: 50,
      killswitchPollMs: 1_000_000,
      clock: () => NOW,
    });
    const fake = makeFakeHandle();
    const governed = registry.register("job-1", fake.handle);

    await expect(governed.done).rejects.toBeInstanceOf(AgentTurnTimeoutError);
    expect(fake.kill).toHaveBeenCalledTimes(1);
  });

  it("reap() force-kills and clears wedged sessions; a settled handle deregisters and frees a slot", async () => {
    const registry = new AgentSessionRegistry({
      turnTimeoutMs: 1_000_000,
      killswitchPollMs: 1_000_000,
      clock: () => NOW,
    });
    const wedged = makeFakeHandle();
    const governedWedged = registry.register("job-wedged", wedged.handle);

    const wedgedIds = registry.reap();
    expect(wedgedIds).toEqual(["job-wedged"]);
    expect(wedged.kill).toHaveBeenCalled();
    expect(registry.live()).toEqual([]);
    await expect(governedWedged.done).rejects.toBeInstanceOf(AgentTurnTimeoutError);

    const settled = makeFakeHandle();
    const governed = registry.register("job-settled", settled.handle);
    settled.resolve(FAKE_RESULT);
    await governed.done;
    expect(registry.live()).toEqual([]);

    const third = makeFakeHandle();
    expect(() => registry.register("job-3", third.handle)).not.toThrow();
  });

  it("killswitch watcher interrupts then hard-kills within grace, and ledgers agent-session-killed", async () => {
    const registry = new AgentSessionRegistry({
      killswitchPollMs: 20,
      graceMs: 30,
      clock: () => NOW,
    });
    const fake = makeFakeHandle();
    const governed = registry.register("job-1", fake.handle);

    engagePause("test pause", NOW);

    await expect(governed.done).rejects.toBeInstanceOf(AgentSessionKilledError);
    expect(fake.interrupt).toHaveBeenCalled();
    expect(fake.kill).toHaveBeenCalled();

    const entry = readLedger().find((e) => e.type === "agent-session-killed");
    expect(entry).toBeDefined();
  });
});
