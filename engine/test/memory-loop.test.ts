import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import type { CompleteRequest } from "../src/kernel/model/port.js";
import { runTask } from "../src/kernel/loop.js";
const NOW = "2026-06-22T10:00:00Z";

describe("loop with memory", () => {
  let dataRoot: string;
  beforeEach(async () => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-ml-")); initData(dataRoot);
    await rememberMemory({ dataRoot, realm: "business", body: "Acme renews in Q3", mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(9) });
  });
  it("injects relevant memory into the system prompt", async () => {
    let sys = "";
    const llm = { complete: async (r: CompleteRequest) => { sys = r.system; return { text: "ok", model: "fake" }; } };
    await runTask({ task: "When does Acme renew?", realm: "business", dataRoot, llm, now: NOW });
    expect(sys).toContain("Relevant memory");
    expect(sys).toContain("Acme renews in Q3");
  });
});
