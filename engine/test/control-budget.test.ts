import { describe, it, expect } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_BUDGET, dayKey, loadDailySpend, recordSpend, estimateTokens, checkBudget, spendPath,
} from "../src/kernel/control/budget.js";
import { budgetDir } from "../src/kernel/control/paths.js";

describe("BC9 budget governor", () => {
  it("dayKey extracts the YYYY-MM-DD prefix", () => {
    expect(dayKey("2026-06-22T10:00:00Z")).toBe("2026-06-22");
  });

  it("spendPath resolves under budgetDir(), which is under JANUS_CONTROL_HOME", () => {
    const p = spendPath("2026-07-11");
    expect(p.startsWith(budgetDir())).toBe(true);
    expect(budgetDir().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
  });

  it("recordSpend accumulates calls and tokens across writes", () => {
    const day = "2026-06-22";
    expect(loadDailySpend(day)).toEqual({ calls: 0, tokens: 0, costUSD: 0 });
    recordSpend(day, 100);
    const after = recordSpend(day, 50);
    expect(after).toEqual({ calls: 2, tokens: 150, costUSD: 0 });
    expect(loadDailySpend(day)).toEqual({ calls: 2, tokens: 150, costUSD: 0 });
  });

  it("recordSpend accumulates costUSD across writes", () => {
    const day = "2026-06-22";
    recordSpend(day, 100, 0.01);
    const after = recordSpend(day, 50, 0.02);
    expect(after.costUSD).toBeCloseTo(0.03);
  });

  it("loadDailySpend defaults costUSD to 0 for an old spend file (backward compat)", () => {
    const day = "2026-06-22";
    const p = spendPath(day);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ calls: 3, tokens: 9 }));
    expect(loadDailySpend(day)).toEqual({ calls: 3, tokens: 9, costUSD: 0 });
  });

  it("estimateTokens approximates ~4 chars per token", () => {
    expect(estimateTokens("aaaa", "bbbb")).toBe(2); // 8 chars / 4
  });

  it("checkBudget allows within all caps", () => {
    expect(checkBudget(DEFAULT_BUDGET, { calls: 1, tokens: 100 }, 0).allowed).toBe(true);
  });

  it("checkBudget refuses on per-job cap (fail safe)", () => {
    const r = checkBudget({ dailyCallCap: 300, perJobCallCap: 2, dailyTokenCap: 5_000_000 }, { calls: 0, tokens: 0 }, 2);
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("per-job");
  });

  it("checkBudget refuses on daily call cap", () => {
    const r = checkBudget({ dailyCallCap: 1, perJobCallCap: 40, dailyTokenCap: 5_000_000 }, { calls: 1, tokens: 0 }, 0);
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("daily call");
  });

  it("checkBudget refuses on daily token cap", () => {
    const r = checkBudget({ dailyCallCap: 300, perJobCallCap: 40, dailyTokenCap: 100 }, { calls: 0, tokens: 100 }, 0);
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("token");
  });

  it("checkBudget refuses on real-cost daily cap", () => {
    const r = checkBudget(
      { ...DEFAULT_BUDGET, dailyCostCapUSD: 5 },
      { calls: 1, tokens: 10, costUSD: 5.01 },
      0,
    );
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain("daily cost cap");
  });

  it("DEFAULT_BUDGET has a real-cost daily cap of $15", () => {
    expect(DEFAULT_BUDGET.dailyCostCapUSD).toBe(15);
  });

  it("checkBudget still allows when cost is under the cap", () => {
    const r = checkBudget(
      { ...DEFAULT_BUDGET, dailyCostCapUSD: 5 },
      { calls: 1, tokens: 10, costUSD: 4.99 },
      0,
    );
    expect(r.allowed).toBe(true);
  });

  it("old spend files (costUSD absent) load as 0 and never trip the cost cap (regression pin)", () => {
    const day = "2026-06-22";
    const p = spendPath(day);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ calls: 3, tokens: 9 }));
    const spend = loadDailySpend(day);
    expect(spend.costUSD).toBe(0);
    expect(checkBudget(DEFAULT_BUDGET, spend, 0).allowed).toBe(true);
  });

  it("loadDailySpend fails safe on a corrupt spend file (no NaN, no fail-open)", () => {
    const day = "2026-06-22";
    const p = spendPath(day);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, "{ this is not valid json");
    expect(loadDailySpend(day)).toEqual({ calls: 0, tokens: 0, costUSD: 0 });
    // the recovered {0,0} must not fail open in checkBudget
    expect(checkBudget(DEFAULT_BUDGET, loadDailySpend(day), 0).allowed).toBe(true);
  });
});
