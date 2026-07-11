// engine/test/control-governed-port.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeGovernedPort } from "../src/kernel/control/governed-port.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { LLMPort } from "../src/kernel/model/port.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { engagePause, KillswitchEngagedError } from "../src/kernel/control/killswitch.js";
import { loadDailySpend, recordSpend, DEFAULT_BUDGET, BudgetExceededError } from "../src/kernel/control/budget.js";

const NOW = "2026-06-22T10:00:00Z";
const req = { system: "sys", messages: [{ role: "user" as const, content: "hi" }] };

describe("BC9+BC8 GovernedPort", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-gov-")); });

  it("delegates, meters spend, and appends a model-call ledger entry per call", async () => {
    const port = makeGovernedPort({ inner: new FakeAdapter("pong"), dataRoot: dir, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test" });
    const r = await port.complete(req);
    expect(r.text).toBe("pong");
    expect(loadDailySpend(dir, "2026-06-22").calls).toBe(1);
    const calls = readLedger(dir).filter((e) => e.type === "model-call");
    expect(calls).toHaveLength(1);
    expect((calls[0].payload as { task?: string })?.task).toBe("(undeclared)");
  });

  it("ledgers the declared task class on the model-call payload when req.task is set", async () => {
    const port = makeGovernedPort({ inner: new FakeAdapter("pong"), dataRoot: dir, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test" });
    await port.complete({ ...req, task: "score" });
    const calls = readLedger(dir).filter((e) => e.type === "model-call");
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
    const port = makeGovernedPort({ inner, dataRoot: dir, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "t" });
    await port.complete(req);
    expect(loadDailySpend(dir, "2026-06-22").tokens).toBe(1500);
    expect(loadDailySpend(dir, "2026-06-22").costUSD).toBeCloseTo(0.0123);
    const calls = readLedger(dir).filter((e) => e.type === "model-call");
    expect(calls[0].detail).toContain("real");
  });

  it("falls back to estimateTokens when the inner port reports no usage", async () => {
    const port = makeGovernedPort({ inner: new FakeAdapter("pong"), dataRoot: dir, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "t" });
    await port.complete(req);
    expect(loadDailySpend(dir, "2026-06-22").tokens).toBeGreaterThan(0);
    expect(loadDailySpend(dir, "2026-06-22").costUSD).toBe(0);
    const calls = readLedger(dir).filter((e) => e.type === "model-call");
    expect(calls[0].detail).toContain("estimated");
  });

  it("hard-aborts with KillswitchEngagedError when paused, before delegating", async () => {
    engagePause(dir, "stop", NOW);
    const port = makeGovernedPort({ inner: new FakeAdapter("should-not-run"), dataRoot: dir, config: DEFAULT_BUDGET, clock: () => NOW, jobId: "test" });
    await expect(port.complete(req)).rejects.toBeInstanceOf(KillswitchEngagedError);
    // No model-call recorded because the abort precedes delegation.
    expect(loadDailySpend(dir, "2026-06-22").calls).toBe(0);
  });

  it("refuses past the per-job cap with BudgetExceededError and ledgers the cap-hit", async () => {
    const config = { dailyCallCap: 300, perJobCallCap: 1, dailyTokenCap: 5_000_000 };
    const port = makeGovernedPort({ inner: new FakeAdapter("ok"), dataRoot: dir, config, clock: () => NOW, jobId: "test" });
    await port.complete(req);                 // 1st ok
    await expect(port.complete(req)).rejects.toBeInstanceOf(BudgetExceededError); // 2nd refused
    expect(readLedger(dir).some((e) => e.type === "spend-cap-hit")).toBe(true);
  });

  it("refuses when the daily call cap is already met", async () => {
    recordSpend(dir, "2026-06-22", 0); // calls = 1
    const config = { dailyCallCap: 1, perJobCallCap: 40, dailyTokenCap: 5_000_000 };
    const port = makeGovernedPort({ inner: new FakeAdapter("ok"), dataRoot: dir, config, clock: () => NOW, jobId: "test" });
    await expect(port.complete(req)).rejects.toBeInstanceOf(BudgetExceededError);
  });
});
