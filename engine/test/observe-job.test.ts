import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLedger } from "../src/kernel/control/ledger.js";
import { listMemoryFiles } from "../src/kernel/memory/record.js";
import { runObserveJob, OBSERVE_MAX_MEMORIES } from "../src/kernel/observe/observe-job.js";
import type { GitLogPort } from "../src/kernel/observe/gitlog.js";

const NOW = "2026-07-12T05:00:00.000Z";
const IN_WINDOW = "2026-07-11T20:00:00.000Z"; // within [now-24h, now]

let src: string;
let dataRoot: string;

const PROJECT_COUNT = 12;

beforeEach(() => {
  src = mkdtempSync(join(tmpdir(), "janus-observe-job-src-"));
  dataRoot = mkdtempSync(join(tmpdir(), "janus-observe-job-data-"));

  for (let i = 0; i < PROJECT_COUNT; i++) {
    const projDir = join(src, `proj-${i}`);
    mkdirSync(projDir, { recursive: true });
    const cwd = `/Users/lucasstamm/proj-${i}`;
    const lines = [
      JSON.stringify({ type: "ai-title", aiTitle: `Work on project ${i}`, sessionId: `s${i}` }),
      JSON.stringify({
        type: "user",
        cwd,
        gitBranch: "main",
        timestamp: IN_WINDOW,
        sessionId: `s${i}`,
        message: { role: "user", content: "..." },
      }),
    ];
    writeFileSync(join(projDir, `s${i}.jsonl`), lines.join("\n") + "\n", "utf8");
  }
});

const fakeGit: GitLogPort = { subjects: () => ["feat: x"] };

describe("runObserveJob", () => {
  it("writes gated episodic digests up to the cap and ledgers the run", async () => {
    const res = await runObserveJob({ dataRoot, realm: "business", sourceDir: src, now: NOW, gitLog: fakeGit });

    expect(res.digests).toBe(PROJECT_COUNT);
    expect(res.written).toBe(OBSERVE_MAX_MEMORIES);
    expect(res.capped).toBe(PROJECT_COUNT - OBSERVE_MAX_MEMORIES);

    const files = listMemoryFiles(dataRoot, "business", "recall");
    expect(files.length).toBe(OBSERVE_MAX_MEMORIES);
    for (const f of files) {
      expect(readFileSync(f, "utf8")).not.toContain("sk-");
    }

    const run = readLedger().find((e) => e.type === "observe-run")!;
    expect(run).toBeDefined();
    expect(run.payload).toMatchObject({
      realm: "business",
      digests: PROJECT_COUNT,
      written: OBSERVE_MAX_MEMORIES,
      capped: PROJECT_COUNT - OBSERVE_MAX_MEMORIES,
    });
  });

  it("is idempotent: a second run over the same window writes nothing new", async () => {
    await runObserveJob({ dataRoot, realm: "business", sourceDir: src, now: NOW, gitLog: fakeGit });
    const res2 = await runObserveJob({ dataRoot, realm: "business", sourceDir: src, now: NOW, gitLog: fakeGit });
    expect(res2.written).toBe(0);
  });
});
