import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { budgetDir } from "./paths.js";

export interface BudgetConfig {
  dailyCallCap: number;
  perJobCallCap: number;
  dailyTokenCap: number;
  // Real-cost cap in USD, checked against DailySpend.costUSD (actual model
  // spend) — independent of the char/4 token estimate. Additive field:
  // missing on an old on-disk config merges to this default (config.ts).
  dailyCostCapUSD: number;
}

export const DEFAULT_BUDGET: BudgetConfig = {
  dailyCallCap: 300,
  perJobCallCap: 40,
  dailyTokenCap: 5_000_000,
  dailyCostCapUSD: 15,
};

export interface DailySpend {
  calls: number;
  tokens: number;
  costUSD: number;
}

export class BudgetExceededError extends Error {
  constructor(reason: string) {
    super(`Budget cap reached — entering degraded mode: ${reason}`);
    this.name = "BudgetExceededError";
  }
}

export function dayKey(now: string): string {
  return now.slice(0, 10);
}

export function spendPath(day: string): string {
  return join(budgetDir(), `${day}.json`);
}

export function loadDailySpend(day: string): DailySpend {
  const p = spendPath(day);
  if (!existsSync(p)) return { calls: 0, tokens: 0, costUSD: 0 };
  try {
    const parsed = JSON.parse(readFileSync(p, "utf8")) as Partial<DailySpend>;
    const calls = Number(parsed?.calls);
    const tokens = Number(parsed?.tokens);
    // costUSD is new; missing/invalid values (old spend files, corruption)
    // default to 0 rather than failing the whole record — backward compat.
    const costUSD = Number.isFinite(Number(parsed?.costUSD)) ? Number(parsed?.costUSD) : 0;
    // Fail safe: a corrupt/invalid spend file must never yield NaN, which would
    // make `NaN >= cap` false and silently fail OPEN. Fall back to a clean count.
    if (!Number.isFinite(calls) || !Number.isFinite(tokens)) return { calls: 0, tokens: 0, costUSD: 0 };
    return { calls, tokens, costUSD };
  } catch {
    return { calls: 0, tokens: 0, costUSD: 0 };
  }
}

export function recordSpend(day: string, tokens: number, costUSD = 0): DailySpend {
  const cur = loadDailySpend(day);
  const next: DailySpend = { calls: cur.calls + 1, tokens: cur.tokens + tokens, costUSD: cur.costUSD + costUSD };
  const p = spendPath(day);
  mkdirSync(budgetDir(), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(next) + "\n");
  return next;
}

// Rough estimate (~4 chars/token); a runaway-loop counter, not a billing meter.
export function estimateTokens(promptText: string, resultText: string): number {
  return Math.ceil((promptText.length + resultText.length) / 4);
}

// Fail-safe pre-check BEFORE a call. jobCalls = calls already made in this job.
export function checkBudget(
  cfg: BudgetConfig,
  daily: DailySpend,
  jobCalls: number,
): { allowed: boolean; reason: string } {
  if (jobCalls >= cfg.perJobCallCap) {
    return { allowed: false, reason: `per-job call cap ${cfg.perJobCallCap} reached` };
  }
  if (daily.calls >= cfg.dailyCallCap) {
    return { allowed: false, reason: `daily call cap ${cfg.dailyCallCap} reached` };
  }
  if (daily.tokens >= cfg.dailyTokenCap) {
    return { allowed: false, reason: `daily token cap ${cfg.dailyTokenCap} reached` };
  }
  if (daily.costUSD >= cfg.dailyCostCapUSD) {
    return { allowed: false, reason: `daily cost cap $${cfg.dailyCostCapUSD} reached` };
  }
  return { allowed: true, reason: "within budget" };
}
