// engine/test/memory-reflect.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { reflectMemory } from "../src/kernel/memory/reflect.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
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
});
