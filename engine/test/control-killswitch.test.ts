import { describe, it, expect } from "vitest";
import {
  isPaused, engagePause, releasePause, assertNotPaused, pauseReason, KillswitchEngagedError,
} from "../src/kernel/control/killswitch.js";
import { killswitchPath } from "../src/kernel/control/paths.js";
import { readLedger } from "../src/kernel/control/ledger.js";

describe("BC8 killswitch (hard abort)", () => {
  it("starts unpaused; assertNotPaused does not throw", () => {
    expect(isPaused()).toBe(false);
    expect(() => assertNotPaused()).not.toThrow();
  });

  it("engagePause flips the flag, records the reason, and appends a ledger entry, under JANUS_CONTROL_HOME", () => {
    engagePause("operator stop", "2026-06-22T10:00:00Z");
    expect(isPaused()).toBe(true);
    expect(pauseReason()).toContain("operator stop");
    expect(killswitchPath().startsWith(process.env.JANUS_CONTROL_HOME!)).toBe(true);
    expect(readLedger().some((e) => e.type === "pause")).toBe(true);
  });

  it("assertNotPaused throws KillswitchEngagedError while paused", () => {
    engagePause("halt", "2026-06-22T10:00:00Z");
    expect(() => assertNotPaused()).toThrow(KillswitchEngagedError);
  });

  it("releasePause clears the flag and appends a resume entry", () => {
    engagePause("halt", "2026-06-22T10:00:00Z");
    releasePause("2026-06-22T10:05:00Z");
    expect(isPaused()).toBe(false);
    expect(() => assertNotPaused()).not.toThrow();
    expect(readLedger().some((e) => e.type === "resume")).toBe(true);
  });

  it("releasePause on an unpaused system is a no-op (no spurious resume ledger entry)", () => {
    releasePause("2026-06-22T10:00:00Z");
    expect(isPaused()).toBe(false);
    expect(readLedger().some((e) => e.type === "resume")).toBe(false);
  });
});
