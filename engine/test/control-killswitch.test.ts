import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isPaused, engagePause, releasePause, assertNotPaused, pauseReason, KillswitchEngagedError,
} from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";

describe("BC8 killswitch (hard abort)", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-kill-")); });

  it("starts unpaused; assertNotPaused does not throw", () => {
    expect(isPaused(dir)).toBe(false);
    expect(() => assertNotPaused(dir)).not.toThrow();
  });

  it("engagePause flips the flag, records the reason, and appends a ledger entry", () => {
    engagePause(dir, "operator stop", "2026-06-22T10:00:00Z");
    expect(isPaused(dir)).toBe(true);
    expect(pauseReason(dir)).toContain("operator stop");
    expect(readLedger(dir).some((e) => e.type === "pause")).toBe(true);
  });

  it("assertNotPaused throws KillswitchEngagedError while paused", () => {
    engagePause(dir, "halt", "2026-06-22T10:00:00Z");
    expect(() => assertNotPaused(dir)).toThrow(KillswitchEngagedError);
  });

  it("releasePause clears the flag and appends a resume entry", () => {
    engagePause(dir, "halt", "2026-06-22T10:00:00Z");
    releasePause(dir, "2026-06-22T10:05:00Z");
    expect(isPaused(dir)).toBe(false);
    expect(() => assertNotPaused(dir)).not.toThrow();
    expect(readLedger(dir).some((e) => e.type === "resume")).toBe(true);
  });

  it("releasePause on an unpaused system is a no-op (no spurious resume ledger entry)", () => {
    releasePause(dir, "2026-06-22T10:00:00Z");
    expect(isPaused(dir)).toBe(false);
    expect(readLedger(dir).some((e) => e.type === "resume")).toBe(false);
  });
});
