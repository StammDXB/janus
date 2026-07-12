import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScheduledJob } from "../src/kernel/control/scheduler.js";
import { registerJob, readJob } from "../src/kernel/control/schedule.js";
import { initData } from "../src/cli/init.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { listOutbox } from "../src/kernel/control/outbox.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { GitLogPort } from "../src/kernel/observe/gitlog.js";
import type { LLMPort } from "../src/kernel/model/port.js";

// Sequence adapter: each call returns the next reply in order (same pattern
// as engine/test/usermodel-anticipate.test.ts's local SeqAdapter).
class SeqAdapter implements LLMPort {
  private i = 0;
  constructor(private readonly replies: string[]) {}
  async complete(_req: unknown): Promise<{ text: string; model: string }> {
    const text = this.replies[Math.min(this.i++, this.replies.length - 1)];
    return { text, model: "fake" };
  }
}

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

  it("dispatches the anticipate kind, prepares a draft, and posts the brief", async () => {
    registerJob(dataRoot, { ...base, id: "ant", kind: "anticipate", realm: "business" });

    const llm = new SeqAdapter([
      "[]", // updateUserModel additions
      JSON.stringify([{ need: "Draft the reopening memo", kind: "doc", confidence: 0.9, rationale: "r" }]),
      "memo body",
    ]);

    const res = await runScheduledJob({ dataRoot, id: "ant", llm, now: NOW });

    expect(res.kind).toBe("anticipate");
    expect(typeof res.anticipated?.preparedOutboxId).toBe("string");

    const led = readLedger().filter((e) => e.type === "scheduled-job-run").at(-1)!;
    expect(led.payload?.kind).toBe("anticipate");

    const drafts = listOutbox(dataRoot, "business").filter((i) => i.status === "draft");
    expect(drafts).toHaveLength(1);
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
