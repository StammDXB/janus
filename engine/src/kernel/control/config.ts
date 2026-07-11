// engine/src/kernel/control/config.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_BUDGET, type BudgetConfig } from "./budget.js";
import { configPath } from "./paths.js";

export interface ControlConfig {
  budget: BudgetConfig;
  autoMergeEnabled: boolean;
}

// Wave 1 = PROPOSE-only until proven: auto-merge stays off.
export const DEFAULT_CONTROL_CONFIG: ControlConfig = {
  budget: DEFAULT_BUDGET,
  autoMergeEnabled: false,
};

export function loadControlConfig(): ControlConfig {
  const p = configPath();
  // Return a FRESH object on every path (never hand back the shared mutable default).
  if (!existsSync(p)) return { budget: { ...DEFAULT_BUDGET }, autoMergeEnabled: false };
  const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<ControlConfig>;
  return {
    budget: { ...DEFAULT_BUDGET, ...(raw.budget ?? {}) },
    autoMergeEnabled: raw.autoMergeEnabled ?? false,
  };
}

export function seedControlConfig(): boolean {
  const p = configPath();
  if (existsSync(p)) return false;
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(DEFAULT_CONTROL_CONFIG, null, 2) + "\n");
  return true;
}
