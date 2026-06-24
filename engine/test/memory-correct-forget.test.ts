import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { writeMemoryFile } from "../src/kernel/memory/record.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import { findMemoryFile, forgetMemory, ProtectedMemoryError } from "../src/kernel/memory/correct.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC10 forget", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-forget-")); initData(dataRoot); });

  it("finds a record across tiers and forgets it, rebuilding the index from files", async () => {
    // rememberMemory returns { written, path?, reason } — NOT an id. Recover the
    // real id from a retrieval hit (SearchHit carries .id).
    await rememberMemory({
      dataRoot, realm: "business", body: "Poisoned fact about Acme that is wrong", mtype: "semantic",
      provenance: "user", now: NOW, scorer: new StubScorer(9),
    });
    const before = retrieveMemory(dataRoot, "business", "Poisoned Acme", NOW);
    const hit = [...before.core, ...before.relevant].find(h => h.body.includes("Poisoned"));
    expect(hit).toBeDefined();
    const id = hit!.id;
    expect(findMemoryFile(dataRoot, "business", id)).not.toBeNull();

    const res = forgetMemory(dataRoot, "business", id);
    expect(res.forgotten).toBe(true);
    expect(findMemoryFile(dataRoot, "business", id)).toBeNull();
    // Index rebuilt from files → forgotten record no longer retrievable.
    const after = retrieveMemory(dataRoot, "business", "Poisoned Acme", NOW);
    expect([...after.core, ...after.relevant].some(h => h.id === id)).toBe(false);
  });

  it("throws when the id is not found", () => {
    expect(() => forgetMemory(dataRoot, "business", "2026-01-01-nonexistent")).toThrow(/not found/);
  });

  it("refuses to forget a safety-tagged record (protected-tag floor)", () => {
    writeMemoryFile(dataRoot, {
      id: "2026-06-23-safety-rule", created: NOW, tier: "core", mtype: "semantic", realm: "business",
      importance: 10, provenance: "user", tags: ["safety"], body: "Never delete the audit ledger.",
    });
    expect(() => forgetMemory(dataRoot, "business", "2026-06-23-safety-rule")).toThrow(ProtectedMemoryError);
    expect(findMemoryFile(dataRoot, "business", "2026-06-23-safety-rule")).not.toBeNull(); // still there
  });
});
