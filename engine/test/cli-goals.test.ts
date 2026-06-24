// engine/test/cli-goals.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { initData } from "../src/cli/init.js";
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

describe("janus goals command group", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-cli-goals-"));
    initData(dir);
  });

  it("registers add and list subcommands", () => {
    const program = buildProgram();
    const goals = program.commands.find((c) => c.name() === "goals");
    expect(goals).toBeDefined();
    const subs = goals!.commands.map((c) => c.name()).sort();
    expect(subs).toEqual(["add", "list"]);
  });

  it("goals add then goals list: shows the goal grouped by domain", async () => {
    await run(["goals", "add", "--realm", "business", "--domain", "economical", "Achieve positive cash flow by Q4", "--data", dir]);
    const out = await run(["goals", "list", "--realm", "business", "--data", dir]);
    expect(out).toContain("### economical");
    expect(out).toContain("- Achieve positive cash flow by Q4");
  });

  it("goals add prints 'added <domain> goal'", async () => {
    const out = await run(["goals", "add", "--realm", "business", "--domain", "professional", "Build a consulting brand", "--data", dir]);
    expect(out).toContain("added professional goal");
  });

  it("goals add appends a goal-added ledger entry", async () => {
    await run(["goals", "add", "--realm", "business", "--domain", "social", "Grow network to 1k followers", "--data", dir]);
    const entries = readLedger(dir);
    expect(entries.some((e) => e.type === "goal-added" && e.detail === "social")).toBe(true);
  });

  it("goals list returns no-goals message when empty", async () => {
    const out = await run(["goals", "list", "--realm", "business", "--data", dir]);
    expect(out).toContain("(no goals yet");
  });

  it("realm threaded: add to business, list personal shows no goals", async () => {
    await run(["goals", "add", "--realm", "business", "--domain", "economical", "Business revenue goal", "--data", dir]);
    const personalOut = await run(["goals", "list", "--realm", "personal", "--data", dir]);
    expect(personalOut).toContain("(no goals yet");
    expect(personalOut).not.toContain("Business revenue goal");
  });

  it("multiple goals in same domain all appear in list", async () => {
    await run(["goals", "add", "--realm", "business", "--domain", "professional", "First goal", "--data", dir]);
    await run(["goals", "add", "--realm", "business", "--domain", "professional", "Second goal", "--data", dir]);
    const out = await run(["goals", "list", "--realm", "business", "--data", dir]);
    expect(out).toContain("- First goal");
    expect(out).toContain("- Second goal");
  });

  it("goals across different domains both appear in list", async () => {
    await run(["goals", "add", "--realm", "business", "--domain", "economical", "Economic goal", "--data", dir]);
    await run(["goals", "add", "--realm", "business", "--domain", "emotional", "Emotional goal", "--data", dir]);
    const out = await run(["goals", "list", "--realm", "business", "--data", dir]);
    expect(out).toContain("### economical");
    expect(out).toContain("- Economic goal");
    expect(out).toContain("### emotional");
    expect(out).toContain("- Emotional goal");
  });

  it("invalid domain: exits with non-zero code and prints error", async () => {
    const saved = process.exitCode;
    try {
      process.exitCode = 0;
      await run(["goals", "add", "--realm", "business", "--domain", "not-a-domain", "Some goal", "--data", dir]);
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = saved;
    }
  });
});
