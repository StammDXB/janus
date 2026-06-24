// engine/test/memory-correct-supersede.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { writeMemoryFile } from "../src/kernel/memory/record.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import { supersedeMemory, findMemoryFile, ProtectedMemoryError } from "../src/kernel/memory/correct.js";

const NOW = "2026-06-23T10:00:00Z";
const FAKE_SECRET = "sk-FAKEKEY0123456789abcd";

describe("BC10 supersede", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-sup-")); initData(dataRoot); });

  it("replaces an old record with a corrected one and rebuilds the index", async () => {
    await rememberMemory({
      dataRoot, realm: "business", body: "Acme renews in Q2 2026", mtype: "semantic",
      provenance: "user", now: NOW, scorer: new StubScorer(9),
    });
    const seed = retrieveMemory(dataRoot, "business", "Acme renew", NOW);
    const oldId = [...seed.core, ...seed.relevant].find(h => h.body.includes("Q2 2026"))!.id;
    const res = await supersedeMemory({
      dataRoot, realm: "business", id: oldId, newBody: "Acme renews in Q3 2026 (corrected)",
      now: "2026-06-23T11:00:00Z", scorer: new StubScorer(9),
    });
    expect(res.oldId).toBe(oldId);
    expect(res.newId).not.toBe(oldId);
    expect(findMemoryFile(dataRoot, "business", oldId)).toBeNull();
    const hits = retrieveMemory(dataRoot, "business", "Acme renew", "2026-06-23T11:00:00Z").relevant.map(h => h.body);
    expect(hits.some(b => b.includes("Q3 2026 (corrected)"))).toBe(true);
    expect(hits.some(b => b.includes("Q2 2026"))).toBe(false);
  });

  it("refuses to supersede a protected record", async () => {
    writeMemoryFile(dataRoot, {
      id: "2026-06-23-safety-rule", created: NOW, tier: "core", mtype: "semantic", realm: "business",
      importance: 10, provenance: "user", tags: ["safety"], body: "Never delete the audit ledger.",
    });
    await expect(supersedeMemory({
      dataRoot, realm: "business", id: "2026-06-23-safety-rule", newBody: "whatever",
      now: NOW, scorer: new StubScorer(9),
    })).rejects.toThrow(ProtectedMemoryError);
  });

  it("refuses a corrected body that contains a secret", async () => {
    await rememberMemory({
      dataRoot, realm: "business", body: "clean fact about quarterly planning", mtype: "semantic",
      provenance: "user", now: NOW, scorer: new StubScorer(9),
    });
    const seed = retrieveMemory(dataRoot, "business", "clean quarterly planning", NOW);
    const id = [...seed.core, ...seed.relevant].find(h => h.body.includes("clean fact"))!.id;
    await expect(supersedeMemory({
      dataRoot, realm: "business", id, newBody: `here is the key ${FAKE_SECRET}`,
      now: NOW, scorer: new StubScorer(9),
    })).rejects.toThrow(/secret/);
  });
});
