// engine/test/control-config.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import {
  loadControlConfig, seedControlConfig, DEFAULT_CONTROL_CONFIG,
} from "../src/kernel/control/config.js";
import { configPath } from "../src/kernel/control/paths.js";
import { initData } from "../src/cli/init.js";

describe("BC9 control config", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-cfg-")); });

  it("loads defaults (autoMerge off, conservative caps) when no file exists", () => {
    const cfg = loadControlConfig();
    expect(cfg.autoMergeEnabled).toBe(false);
    expect(cfg.budget.dailyCallCap).toBe(300);
    expect(cfg.budget.perJobCallCap).toBe(40);
    expect(cfg.budget.dailyTokenCap).toBe(5_000_000);
    expect(cfg.budget.dailyCostCapUSD).toBe(15);
  });

  it("seedControlConfig writes the default config once, under JANUS_CONTROL_HOME, and is idempotent", () => {
    expect(seedControlConfig()).toBe(true);
    expect(existsSync(configPath())).toBe(true);
    expect(configPath().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
    expect(seedControlConfig()).toBe(false); // already present
  });

  it("merges a partial on-disk config over defaults", () => {
    const p = configPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ budget: { dailyCallCap: 150 } }));
    const cfg = loadControlConfig();
    expect(cfg.budget.dailyCallCap).toBe(150);     // overridden
    expect(cfg.budget.perJobCallCap).toBe(40);     // default preserved
    expect(cfg.budget.dailyCostCapUSD).toBe(15);   // new field, default preserved
    expect(cfg.autoMergeEnabled).toBe(false);      // default preserved
  });

  it("an old on-disk budget config predating dailyCostCapUSD still merges to the default (backward compat)", () => {
    const p = configPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ budget: { dailyCallCap: 300, perJobCallCap: 40, dailyTokenCap: 5_000_000 } }));
    const cfg = loadControlConfig();
    expect(cfg.budget.dailyCostCapUSD).toBe(15);
  });

  it("initData seeds the control config under JANUS_CONTROL_HOME, NOT under dataRoot/control/config.json", () => {
    initData(dir);
    expect(existsSync(configPath())).toBe(true);
    expect(configPath().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
    expect(existsSync(join(dir, "control", "config.json"))).toBe(false);
    expect(existsSync(join(dir, "control", "proposals"))).toBe(true);
  });

  it("DEFAULT_CONTROL_CONFIG is PROPOSE-only in Wave 1", () => {
    expect(DEFAULT_CONTROL_CONFIG.autoMergeEnabled).toBe(false);
  });

  it("loads webEnabled:false by default when no file exists (S7)", () => {
    const cfg = loadControlConfig();
    expect(cfg.webEnabled).toBe(false);
  });

  it("DEFAULT_CONTROL_CONFIG has webEnabled false (S7)", () => {
    expect(DEFAULT_CONTROL_CONFIG.webEnabled).toBe(false);
  });

  it("a config file with webEnabled:true round-trips through loadControlConfig (S7)", () => {
    const p = configPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ webEnabled: true }));
    const cfg = loadControlConfig();
    expect(cfg.webEnabled).toBe(true);
  });

  it("seedControlConfig writes webEnabled:false in the seeded file (S7)", () => {
    seedControlConfig();
    const cfg = loadControlConfig();
    expect(cfg.webEnabled).toBe(false);
  });

  it("FAILS CLOSED on a corrupt config.json — returns the deny-everything default, never throws, never web-on", () => {
    // loadControlConfig is read from the agent chokepoint (agent-guard reads
    // .webEnabled). A corrupt file must not crash the guard, and the safe
    // interpretation of an unreadable config is web OFF, not a throw.
    const p = configPath();
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, "{ this is not valid json ]]");
    expect(() => loadControlConfig()).not.toThrow();
    const cfg = loadControlConfig();
    expect(cfg.webEnabled).toBe(false);
    expect(cfg.autoMergeEnabled).toBe(false);
    expect(cfg.budget.dailyCallCap).toBe(300);
  });
});
