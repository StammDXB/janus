// engine/src/kernel/control/config.ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { DEFAULT_BUDGET, type BudgetConfig } from "./budget.js";
import { configPath } from "./paths.js";

export interface ControlConfig {
  budget: BudgetConfig;
  autoMergeEnabled: boolean;
  // S7: governed web-fetch is disabled by default. The operator must
  // explicitly opt in (`janus web enable`) AND allowlist at least one host
  // before the web.fetch tool's handler will do anything (see kernel/tools/web-tools.ts).
  webEnabled: boolean;
}

// Wave 1 = PROPOSE-only until proven: auto-merge stays off.
export const DEFAULT_CONTROL_CONFIG: ControlConfig = {
  budget: DEFAULT_BUDGET,
  autoMergeEnabled: false,
  webEnabled: false,
};

export function loadControlConfig(): ControlConfig {
  const p = configPath();
  // Return a FRESH object on every path (never hand back the shared mutable default).
  if (!existsSync(p)) return { budget: { ...DEFAULT_BUDGET }, autoMergeEnabled: false, webEnabled: false };
  let raw: Partial<ControlConfig>;
  try {
    raw = JSON.parse(readFileSync(p, "utf8")) as Partial<ControlConfig>;
  } catch {
    // FAIL CLOSED. loadControlConfig is read from the agent chokepoint
    // (agent-guard reads .webEnabled); a corrupt config.json throwing there
    // would crash the guard, and the safe reading of "unreadable config" is the
    // deny-everything default (web off, auto-merge off) — never a throw, and
    // never web-on. Mirrors loadWebAllowlist's fail-closed read.
    return { budget: { ...DEFAULT_BUDGET }, autoMergeEnabled: false, webEnabled: false };
  }
  return {
    budget: { ...DEFAULT_BUDGET, ...(raw.budget ?? {}) },
    autoMergeEnabled: raw.autoMergeEnabled ?? false,
    webEnabled: raw.webEnabled ?? false,
  };
}

/** Persists the full config (load-merge-write pattern belongs to the caller —
 *  this always overwrites with exactly what it is given). CLI-only writer
 *  (`janus web enable|disable`); handlers only ever read via loadControlConfig. */
export function saveControlConfig(cfg: ControlConfig): void {
  const p = configPath();
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n");
}

export function seedControlConfig(): boolean {
  const p = configPath();
  if (existsSync(p)) return false;
  mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
  writeFileSync(p, JSON.stringify(DEFAULT_CONTROL_CONFIG, null, 2) + "\n");
  return true;
}
