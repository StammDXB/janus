// engine/test/cli-schedule-kinds.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { readJob } from "../src/kernel/control/schedule.js";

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

describe("cli schedule register — new job kinds", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-cli-schedkinds-")); });

  it("registers an observe job with --kind and --source", async () => {
    await run(["schedule", "register", "observe-daily", "--kind", "observe", "--realm", "business",
      "--hour", "8", "--minute", "40", "--source", "/tmp/fixture", "--data", dataRoot]);
    const j = readJob(dataRoot, "observe-daily");
    expect(j.kind).toBe("observe");
    expect(j.params?.sourceDir).toBe("/tmp/fixture");
  });

  it("registers an anticipate job with --kind and no --source", async () => {
    await run(["schedule", "register", "anticipate-daily", "--kind", "anticipate", "--realm", "business",
      "--hour", "9", "--data", dataRoot]);
    const j = readJob(dataRoot, "anticipate-daily");
    expect(j.kind).toBe("anticipate");
  });

  it("defaults to reflect-reindex when --kind is omitted (existing behavior untouched)", async () => {
    await run(["schedule", "register", "nightly", "--realm", "business", "--data", dataRoot]);
    const j = readJob(dataRoot, "nightly");
    expect(j.kind).toBe("reflect-reindex");
  });
});
