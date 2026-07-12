import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScheduledJob } from "../src/kernel/control/scheduler.js";
import { registerJob, readJob } from "../src/kernel/control/schedule.js";
import { initData } from "../src/cli/init.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { GitLogPort } from "../src/kernel/observe/gitlog.js";

const NOW = "2026-07-12T05:00:00.000Z";
const IN_WINDOW = "2026-07-11T20:00:00.000Z"; // within the observe job's [now-24h, now]

const base = { cadence: "daily@08:40", hour: 8, minute: 40, actionClass: "AUTO" as const, createdAt: NOW };

let dataRoot: string;
let src: string;

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-schedkinds-run-"));
  initData(d);
  return d;
}

beforeEach(() => {
  dataRoot = tmp();
  src = mkdtempSync(join(tmpdir(), "janus-schedkinds-src-"));
  const projDir = join(src, "proj-a");
  mkdirSync(projDir, { recursive: true });
  const lines = [
    JSON.stringify({ type: "ai-title", aiTitle: "Fix Nara booking pipeline", sessionId: "s1" }),
    JSON.stringify({
      type: "user",
      cwd: "/Users/lucasstamm/nara",
      gitBranch: "main",
      timestamp: IN_WINDOW,
      sessionId: "s1",
      message: { role: "user", content: "..." },
    }),
  ];
  writeFileSync(join(projDir, "s1.jsonl"), lines.join("\n") + "\n", "utf8");
});

const noCommits: GitLogPort = { subjects: () => [] };

describe("runScheduledJob — dispatch on job.kind", () => {
  it("dispatches the observe kind, writes memories, and ledgers the kind", async () => {
    registerJob(dataRoot, { ...base, id: "obs", kind: "observe", realm: "business", params: { sourceDir: src } });

    const res = await runScheduledJob({
      dataRoot, id: "obs", llm: new FakeAdapter("(unused)"), now: NOW,
      deps: { gitLog: noCommits },
    });

    expect(res.kind).toBe("observe");
    expect(res.observed?.written).toBeGreaterThan(0);

    const led = readLedger().filter((e) => e.type === "scheduled-job-run").at(-1)!;
    expect(led.payload?.kind).toBe("observe");
    expect(readJob(dataRoot, "obs").lastRunAt).toBe(NOW);
  });

  it("fails closed on the anticipate kind (T5 wires the real job)", async () => {
    registerJob(dataRoot, { ...base, id: "ant", kind: "anticipate", realm: "business" });

    await expect(
      runScheduledJob({ dataRoot, id: "ant", llm: new FakeAdapter("(unused)"), now: NOW }),
    ).rejects.toThrow(/anticipate job not yet wired/);
  });

  it("reflect-reindex path stays byte-equivalent (kind included, existing fields unchanged)", async () => {
    registerJob(dataRoot, { ...base, id: "reflect", kind: "reflect-reindex", realm: "business" });

    const res = await runScheduledJob({ dataRoot, id: "reflect", llm: new FakeAdapter("summary"), now: NOW });

    expect(res.kind).toBe("reflect-reindex");
    expect(typeof res.distilled).toBe("number");
    expect(typeof res.pruned).toBe("number");
    expect(typeof res.indexed).toBe("number");
  });
});
