// engine/test/control-governed-agent-port.test.ts
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAgentPort } from "../src/kernel/agent/adapters/fake-agent.js";
import type { AgentTurnArgs, AgentTurnResult } from "../src/kernel/agent/port.js";
import { WorkDirRejectedError } from "../src/kernel/control/agent-guard.js";
import { BudgetExceededError, DEFAULT_BUDGET, dayKey, loadDailySpend, recordSpend } from "../src/kernel/control/budget.js";
import { makeGovernedAgentPort } from "../src/kernel/control/governed-agent-port.js";
import { engagePause, KillswitchEngagedError } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { controlHome } from "../src/kernel/control/paths.js";
import { PersonalRealmCloudWallError } from "../src/kernel/model/realm-guard.js";

const NOW = "2026-07-12T10:00:00Z";

const STUB_RESULT: AgentTurnResult = {
  text: "",
  stopReason: "end_turn",
  sessionId: "s",
  numTurns: 1,
  permissionDenialCount: 0,
};

function baseArgs(cwd: string, overrides: Partial<AgentTurnArgs> = {}): AgentTurnArgs {
  return { prompt: "do it", task: "task", realm: "business", cwd, ...overrides };
}

// FakeAgentPort only resolves `done` once its scripted events are fully
// drained (the generator resolves `done` after the last event), so any
// test that awaits `done` must first consume `events`.
async function drain(handle: { events: AsyncIterable<unknown> }): Promise<void> {
  for await (const _ of handle.events) {
    // no-op — draining is the point
  }
}

describe("control/governed-agent-port: makeGovernedAgentPort", () => {
  let cwd: string;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "janus-gap-cwd-"));
  });

  afterEach(() => {
    rmSync(cwd, { recursive: true, force: true });
  });

  it("rejects realm:personal with PersonalRealmCloudWallError before inner.startTurn is called", async () => {
    const inner = new FakeAgentPort({ events: [], result: STUB_RESULT });
    const spy = vi.spyOn(inner, "startTurn");
    const port = makeGovernedAgentPort({ inner, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "job-1" });

    await expect(port.startTurn(baseArgs(cwd, { realm: "personal" }))).rejects.toBeInstanceOf(
      PersonalRealmCloudWallError,
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects with KillswitchEngagedError while paused, no spawn", async () => {
    engagePause("test pause", NOW);
    const inner = new FakeAgentPort({ events: [], result: STUB_RESULT });
    const spy = vi.spyOn(inner, "startTurn");
    const port = makeGovernedAgentPort({ inner, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "job-1" });

    await expect(port.startTurn(baseArgs(cwd))).rejects.toBeInstanceOf(KillswitchEngagedError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("rejects with BudgetExceededError when the daily budget is already exhausted, ledgers spend-cap-hit", async () => {
    const config = { dailyCallCap: 1, perJobCallCap: 40, dailyTokenCap: 5_000_000 };
    recordSpend(dayKey(NOW), 0); // seeds daily calls = 1, at the cap
    const inner = new FakeAgentPort({ events: [], result: STUB_RESULT });
    const spy = vi.spyOn(inner, "startTurn");
    const port = makeGovernedAgentPort({ inner, config, clock: () => NOW, jobId: "job-1" });

    await expect(port.startTurn(baseArgs(cwd))).rejects.toBeInstanceOf(BudgetExceededError);
    expect(spy).not.toHaveBeenCalled();
    expect(readLedger().some((e) => e.type === "spend-cap-hit")).toBe(true);
  });

  it("rejects an invalid cwd (inside controlHome()) before any spawn", async () => {
    const inner = new FakeAgentPort({ events: [], result: STUB_RESULT });
    const spy = vi.spyOn(inner, "startTurn");
    const port = makeGovernedAgentPort({ inner, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "job-1" });

    await expect(port.startTurn(baseArgs(controlHome()))).rejects.toBeInstanceOf(WorkDirRejectedError);
    expect(spy).not.toHaveBeenCalled();
  });

  it("happy path: meters spend from the fake usage/cost and ledgers agent-turn with task/model/numTurns/costUSD", async () => {
    const script = {
      events: [
        { kind: "session-start" as const, sessionId: "sess-1", model: "claude-sonnet-5" },
        { kind: "text-delta" as const, text: "hi" },
        { kind: "turn-done" as const, stopReason: "end_turn", numTurns: 2 },
      ],
      result: {
        text: "hi",
        usage: { inputTokens: 100, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
        costUSD: 0.02,
        stopReason: "end_turn",
        sessionId: "sess-1",
        numTurns: 2,
        permissionDenialCount: 0,
      },
    };
    const inner = new FakeAgentPort(script);
    const port = makeGovernedAgentPort({ inner, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "job-1" });

    const handle = await port.startTurn(baseArgs(cwd, { task: "task" }));
    await drain(handle);
    const result = await handle.done;

    expect(result.sessionId).toBe("sess-1");
    expect(loadDailySpend(dayKey(NOW)).tokens).toBe(150);
    expect(loadDailySpend(dayKey(NOW)).costUSD).toBeCloseTo(0.02);

    const entry = readLedger().find((e) => e.type === "agent-turn");
    expect(entry).toBeDefined();
    expect(entry?.payload?.task).toBe("task");
    expect(entry?.payload?.model).toBe("claude-sonnet-5");
    expect(entry?.payload?.numTurns).toBe(2);
    expect(entry?.payload?.costUSD).toBeCloseTo(0.02);
  });
});
