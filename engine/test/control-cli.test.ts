// engine/test/control-cli.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { isPaused, engagePause } from "../src/kernel/control/killswitch.js";
import { readLedger } from "../src/kernel/control/ledger.js";

async function run(args: string[]): Promise<string> {
  const out: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { out.push(String(m)); });
  try {
    await buildProgram().parseAsync(["node", "janus", ...args]);
  } finally {
    spy.mockRestore();
  }
  return out.join("\n");
}

describe("control CLI commands", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-cli-")); });

  it("pause engages the killswitch and ledgers it; resume clears it", async () => {
    await run(["pause", "manual stop", "--data", dir]);
    expect(isPaused(dir)).toBe(true);
    expect(readLedger(dir).some((e) => e.type === "pause")).toBe(true);

    await run(["resume", "--data", dir]);
    expect(isPaused(dir)).toBe(false);
    expect(readLedger(dir).some((e) => e.type === "resume")).toBe(true);
  });

  it("ledger --verify reports an intact chain", async () => {
    await run(["pause", "x", "--data", dir]);
    const out = await run(["ledger", "--verify", "--data", dir]);
    expect(out.toLowerCase()).toContain("ok");
  });

  it("budget prints the cap and today's spend", async () => {
    const out = await run(["budget", "--data", dir]);
    expect(out).toContain("300"); // daily call cap
    expect(out.toLowerCase()).toContain("calls");
    expect(out).toContain("$"); // real spend figure
  });

  it("remember routes through the GovernedPort — a paused system aborts before any model call", async () => {
    engagePause(dir, "halt", "2026-06-22T10:00:00Z");
    await expect(
      run(["remember", "a clean fact about acme", "--realm", "business", "--data", dir]),
    ).rejects.toThrow(/pause|killswitch/i);
  });
});
