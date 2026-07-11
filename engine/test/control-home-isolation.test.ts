// engine/test/control-home-isolation.test.ts
import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// Module-level state to assert the env value differs between two consecutive
// tests (i.e. a fresh tmp dir is minted per test, not reused across the file).
let seenInPreviousTest: string | undefined;

describe("control home test isolation", () => {
  it("sets JANUS_CONTROL_HOME to a real, existing tmp dir outside ~/.janus/control (test 1)", () => {
    const value = process.env.JANUS_CONTROL_HOME;
    expect(value).toBeTruthy();
    expect(value).not.toBe(join(homedir(), ".janus", "control"));
    expect(existsSync(value!)).toBe(true);
    seenInPreviousTest = value;
  });

  it("mints a different tmp dir for the next test (test 2)", () => {
    const value = process.env.JANUS_CONTROL_HOME;
    expect(value).toBeTruthy();
    expect(value).not.toBe(join(homedir(), ".janus", "control"));
    expect(existsSync(value!)).toBe(true);
    expect(value).not.toBe(seenInPreviousTest);
  });
});
