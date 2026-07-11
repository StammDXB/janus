// engine/test/control-governed-port.test.ts
import { describe, it, expect } from "vitest";
import { makeGovernedPort } from "../src/kernel/control/governed-port.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { LLMPort } from "../src/kernel/model/port.js";
import { readLedger, ledgerPath } from "../src/kernel/control/ledger.js";
import { engagePause, KillswitchEngagedError } from "../src/kernel/control/killswitch.js";
import { loadDailySpend, recordSpend, DEFAULT_BUDGET, BudgetExceededError } from "../src/kernel/control/budget.js";

const NOW = "2026-06-22T10:00:00Z";
const req = { system: "sys", messages: [{ role: "user" as const, content: "hi" }] };

// GovernedPortArgs has no dataRoot — killswitch/budget/ledger all resolve the
// control home from control/paths.ts (JANUS_CONTROL_HOME, isolated per-test by
// engine/test/setup.ts) on their own. See s3-vault T9.
describe("BC9+BC8 GovernedPort", () => {
  it("delegates, meters spend, and appends a model-call ledger entry per call", async () => {
    const port = makeGovernedPort({ inner: new FakeAdapter("pong"), config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test" });
    const r = await port.complete(req);
    expect(r.text).toBe("pong");
    expect(loadDailySpend("2026-06-22").calls).toBe(1);
    const calls = readLedger().filter((e) => e.type === "model-call");
    expect(calls).toHaveLength(1);
    expect((calls[0].payload as { task?: string })?.task).toBe("(undeclared)");
  });

  it("ledgers the declared task class on the model-call payload when req.task is set", async () => {
    const port = makeGovernedPort({ inner: new FakeAdapter("pong"), config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test" });
    await port.complete({ ...req, task: "score" });
    const calls = readLedger().filter((e) => e.type === "model-call");
    expect((calls[0].payload as { task?: string })?.task).toBe("score");
  });

  it("meters real SDK usage/cost when the inner port reports them, not chars/4", async () => {
    const inner: LLMPort = {
      complete: async () => ({
        text: "hi",
        model: "m",
        usage: { inputTokens: 1000, outputTokens: 500, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
        costUSD: 0.0123,
      }),
    };
    const port = makeGovernedPort({ inner, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "t" });
    await port.complete(req);
    expect(loadDailySpend("2026-06-22").tokens).toBe(1500);
    expect(loadDailySpend("2026-06-22").costUSD).toBeCloseTo(0.0123);
    const calls = readLedger().filter((e) => e.type === "model-call");
    expect(calls[0].detail).toContain("real");
  });

  it("falls back to estimateTokens when the inner port reports no usage", async () => {
    const port = makeGovernedPort({ inner: new FakeAdapter("pong"), config: DEFAULT_BUDGET, clock: () => NOW, jobId: "t" });
    await port.complete(req);
    expect(loadDailySpend("2026-06-22").tokens).toBeGreaterThan(0);
    expect(loadDailySpend("2026-06-22").costUSD).toBe(0);
    const calls = readLedger().filter((e) => e.type === "model-call");
    expect(calls[0].detail).toContain("estimated");
  });

  it("hard-aborts with KillswitchEngagedError when paused, before delegating", async () => {
    engagePause("stop", NOW);
    const port = makeGovernedPort({ inner: new FakeAdapter("should-not-run"), config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test" });
    await expect(port.complete(req)).rejects.toBeInstanceOf(KillswitchEngagedError);
    // No model-call recorded because the abort precedes delegation.
    expect(loadDailySpend("2026-06-22").calls).toBe(0);
  });

  it("refuses past the per-job cap with BudgetExceededError and ledgers the cap-hit", async () => {
    const config = { dailyCallCap: 300, perJobCallCap: 1, dailyTokenCap: 5_000_000 };
    const port = makeGovernedPort({ inner: new FakeAdapter("ok"), config, clock: () => NOW, jobId: "test" });
    await port.complete(req);                 // 1st ok
    await expect(port.complete(req)).rejects.toBeInstanceOf(BudgetExceededError); // 2nd refused
    expect(readLedger().some((e) => e.type === "spend-cap-hit")).toBe(true);
  });

  it("refuses when the daily call cap is already met", async () => {
    recordSpend("2026-06-22", 0); // calls = 1
    const config = { dailyCallCap: 1, perJobCallCap: 40, dailyTokenCap: 5_000_000 };
    const port = makeGovernedPort({ inner: new FakeAdapter("ok"), config, clock: () => NOW, jobId: "test" });
    await expect(port.complete(req)).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it("needs no dataRoot at all — killswitch abort and spend-cap ledger entries land under JANUS_CONTROL_HOME", async () => {
    const config = { dailyCallCap: 300, perJobCallCap: 1, dailyTokenCap: 5_000_000 };
    const port = makeGovernedPort({ inner: new FakeAdapter("ok"), config, clock: () => NOW, jobId: "test" });
    await port.complete(req); // 1st ok
    await expect(port.complete(req)).rejects.toBeInstanceOf(BudgetExceededError); // 2nd refused
    expect(readLedger().some((e) => e.type === "spend-cap-hit")).toBe(true);
    expect(ledgerPath().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);

    engagePause("stop", NOW);
    const port2 = makeGovernedPort({ inner: new FakeAdapter("should-not-run"), config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test2" });
    await expect(port2.complete(req)).rejects.toBeInstanceOf(KillswitchEngagedError);
  });
});
