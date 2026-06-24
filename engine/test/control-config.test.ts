// engine/test/control-config.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import {
  loadControlConfig, seedControlConfig, controlConfigPath, DEFAULT_CONTROL_CONFIG,
} from "../src/kernel/control/config.js";
import { initData } from "../src/cli/init.js";

describe("BC9 control config", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-cfg-")); });

  it("loads defaults (autoMerge off, conservative caps) when no file exists", () => {
    const cfg = loadControlConfig(dir);
    expect(cfg.autoMergeEnabled).toBe(false);
    expect(cfg.budget.dailyCallCap).toBe(300);
    expect(cfg.budget.perJobCallCap).toBe(40);
    expect(cfg.budget.dailyTokenCap).toBe(5_000_000);
  });

  it("seedControlConfig writes the default config once and is idempotent", () => {
    expect(seedControlConfig(dir)).toBe(true);
    expect(existsSync(controlConfigPath(dir))).toBe(true);
    expect(seedControlConfig(dir)).toBe(false); // already present
  });

  it("merges a partial on-disk config over defaults", () => {
    const p = controlConfigPath(dir);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ budget: { dailyCallCap: 150 } }));
    const cfg = loadControlConfig(dir);
    expect(cfg.budget.dailyCallCap).toBe(150);     // overridden
    expect(cfg.budget.perJobCallCap).toBe(40);     // default preserved
    expect(cfg.autoMergeEnabled).toBe(false);      // default preserved
  });

  it("initData seeds the control config and control dirs", () => {
    initData(dir);
    expect(existsSync(controlConfigPath(dir))).toBe(true);
    expect(existsSync(join(dir, "control", "proposals"))).toBe(true);
    expect(existsSync(join(dir, "control", "budget"))).toBe(true);
  });

  it("DEFAULT_CONTROL_CONFIG is PROPOSE-only in Wave 1", () => {
    expect(DEFAULT_CONTROL_CONFIG.autoMergeEnabled).toBe(false);
  });
});
