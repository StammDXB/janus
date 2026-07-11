// engine/test/memory-reflect.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { reflectMemory, parseScoredLines } from "../src/kernel/memory/reflect.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import type { Scorer, ScoreInput } from "../src/kernel/memory/scorer.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { LLMPort } from "../src/kernel/model/port.js";

describe("reflect", () => {
  let dataRoot: string;
  beforeEach(async () => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-ref-")); initData(dataRoot);
    await rememberMemory({ dataRoot, realm: "business", body: "Asked about Acme pricing", mtype: "episodic", provenance: "agent", now: "2026-06-20T10:00:00Z", scorer: new StubScorer(6) });
  });
  it("distills episodic recall into an archival semantic memory", async () => {
    const llm: LLMPort = { complete: async () => ({ text: "Acme is price-sensitive on renewals.", model: "fake" }) };
    const res = await reflectMemory({ dataRoot, realm: "business", llm, now: "2026-06-22T10:00:00Z", scorer: new StubScorer(8) });
    expect(res.distilled).toBeGreaterThanOrEqual(1);
    expect(retrieveMemory(dataRoot, "business", "Acme price sensitive", "2026-06-22T10:00:00Z").relevant.some(h => h.tier === "archival")).toBe(true);
  });

  it("declares task: 'consolidate' on the distillation completion request", async () => {
    const fake = new FakeAdapter("Acme is price-sensitive on renewals.");
    await reflectMemory({ dataRoot, realm: "business", llm: fake, now: "2026-06-22T10:00:00Z", scorer: new StubScorer(8) });
    expect(fake.lastRequest?.task).toBe("consolidate");
  });

  it("uses the per-line score from the distillation reply and never consults the fallback scorer", async () => {
    const tripwireScorer: Scorer = {
      score: (_i: ScoreInput) => {
        throw new Error("scorer must not be consulted for scored lines");
      },
    };
    // Note: second lesson uses 5 (not the plan's illustrative 3) — gate.ts's
    // DEFAULT_THRESHOLD=4 already rejects agent-provenance facts scored below
    // 4 (pre-existing, unrelated to this task); 3 would correctly be dropped
    // by the gate, making distilled===1 the real behavior, not a bug.
    const fake = new FakeAdapter("8|Uses AED invoicing\n5|Prefers morning calls");
    const res = await reflectMemory({ dataRoot, realm: "business", llm: fake, now: "2026-06-22T10:00:00Z", scorer: tripwireScorer });
    expect(res.distilled).toBe(2);
    const hits = retrieveMemory(dataRoot, "business", "invoicing morning calls", "2026-06-22T10:00:00Z").relevant;
    const archival = hits.filter((h) => h.tier === "archival");
    expect(archival.some((h) => h.importance === 8 && h.body === "Uses AED invoicing")).toBe(true);
    expect(archival.some((h) => h.importance === 5 && h.body === "Prefers morning calls")).toBe(true);
  });

  it("falls back to the caller's scorer exactly once for a line with no score prefix", async () => {
    let calls = 0;
    const countingScorer: Scorer = {
      score: async (_i: ScoreInput) => {
        calls += 1;
        return 5;
      },
    };
    const fake = new FakeAdapter("A lesson with no score prefix");
    const res = await reflectMemory({ dataRoot, realm: "business", llm: fake, now: "2026-06-22T10:00:00Z", scorer: countingScorer });
    expect(res.distilled).toBe(1);
    expect(calls).toBe(1);
  });

  it("parseScoredLines parses, clamps, and passes through unscored lines", () => {
    expect(parseScoredLines("8|A\nnoise line\n11|B")).toEqual([
      { score: 8, lesson: "A" },
      { score: null, lesson: "noise line" },
      { score: 10, lesson: "B" },
    ]);
  });
});
