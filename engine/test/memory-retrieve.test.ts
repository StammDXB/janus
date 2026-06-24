// engine/test/memory-retrieve.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
const NOW = "2026-06-22T10:00:00Z";

describe("remember + retrieve", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-ret-")); initData(dataRoot); });

  it("remembers an admitted fact and retrieves it by query", async () => {
    const w = await rememberMemory({ dataRoot, realm: "business", body: "Client Acme renews in Q3 2026", mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(8) });
    expect(w.written).toBe(true);
    expect(retrieveMemory(dataRoot, "business", "Acme renew", NOW).relevant.some(h => h.body.includes("Acme"))).toBe(true);
  });
  it("does not retrieve a personal memory in the business realm", async () => {
    await rememberMemory({ dataRoot, realm: "personal", body: "Vet appointment for the dogs", mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(8) });
    expect(retrieveMemory(dataRoot, "business", "dogs vet", NOW).relevant).toHaveLength(0);
  });
  it("refuses to remember a secret", async () => {
    const w = await rememberMemory({ dataRoot, realm: "business", body: "token sk-ABCD1234efgh5678ijklmnop", mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(9) });
    expect(w.written).toBe(false); expect(w.reason).toMatch(/secret/i);
  });
});
