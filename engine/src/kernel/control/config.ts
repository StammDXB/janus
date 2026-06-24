// engine/src/kernel/control/config.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEFAULT_BUDGET, type BudgetConfig } from "./budget.js";

export interface ControlConfig {
  budget: BudgetConfig;
  autoMergeEnabled: boolean;
}

// Wave 1 = PROPOSE-only until proven: auto-merge stays off.
export const DEFAULT_CONTROL_CONFIG: ControlConfig = {
  budget: DEFAULT_BUDGET,
  autoMergeEnabled: false,
};

export function controlConfigPath(dataRoot: string): string {
  return join(dataRoot, "control", "config.json");
}

export function loadControlConfig(dataRoot: string): ControlConfig {
  const p = controlConfigPath(dataRoot);
  // Return a FRESH object on every path (never hand back the shared mutable default).
  if (!existsSync(p)) return { budget: { ...DEFAULT_BUDGET }, autoMergeEnabled: false };
  const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<ControlConfig>;
  return {
    budget: { ...DEFAULT_BUDGET, ...(raw.budget ?? {}) },
    autoMergeEnabled: raw.autoMergeEnabled ?? false,
  };
}

export function seedControlConfig(dataRoot: string): boolean {
  const p = controlConfigPath(dataRoot);
  if (existsSync(p)) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(DEFAULT_CONTROL_CONFIG, null, 2) + "\n");
  return true;
}
