import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { runScheduledJob } from "../src/kernel/control/scheduler.js";
import { registerJob, readJob } from "../src/kernel/control/schedule.js";
import { initData } from "../src/cli/init.js";
import { writeMemoryFile } from "../src/kernel/memory/record.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import type { LLMPort } from "../src/kernel/model/port.js";

const NOW = "2026-06-23T10:00:00Z";
function tmp() { const d = mkdtempSync(join(tmpdir(), "janus-run-")); initData(d); return d; }
function fakeLlm(text: string): LLMPort { return { async complete() { return { text, model: "fake" }; } }; }

describe("runScheduledJob", () => {
  it("reflects + reindexes under the lock, marks the run, and ledgers a scheduled-job-run", async () => {
    const d = tmp();
    try {
      registerJob(d, { id: "nightly-reflect", kind: "reflect-reindex", realm: "business",
        cadence: "nightly@03:00", hour: 3, minute: 0, actionClass: "AUTO", createdAt: NOW });
      // Seed a recall-tier episodic memory so reflect makes a model call.
      writeMemoryFile(d, { id: "2026-06-20-note", created: "2026-06-20T10:00:00Z", tier: "recall",
        mtype: "episodic", realm: "business", importance: 5, provenance: "user", tags: [],
        body: "Met Acme; they want a Q3 proposal." });
      const res = await runScheduledJob({ dataRoot: d, id: "nightly-reflect", llm: fakeLlm("Acme wants a Q3 proposal."), now: NOW });
      expect(res.ran).toBe(true);
      expect(readJob(d, "nightly-reflect").lastRunAt).toBe(NOW);
      const types = readLedger(d).map((e) => e.type);
      expect(types).toContain("scheduled-job-run");
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
