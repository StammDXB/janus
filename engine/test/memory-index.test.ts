// engine/test/memory-index.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeMemoryFile } from "../src/kernel/memory/record.js";
import { reindexMemory, searchIndex } from "../src/kernel/memory/index-db.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";

const NOW = "2026-07-11T10:00:00Z";

describe("memory index", () => {
  let dataRoot: string;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-idx-"));
    initData(dataRoot);
    writeMemoryFile(dataRoot, { id: "a", created: "2026-06-01T00:00:00Z", tier: "archival", mtype: "semantic", realm: "business", importance: 8, provenance: "user", tags: [], body: "The owner prefers bar charts over pie charts." });
    writeMemoryFile(dataRoot, { id: "b", created: "2026-06-02T00:00:00Z", tier: "archival", mtype: "semantic", realm: "personal", importance: 5, provenance: "user", tags: [], body: "Dogs need a morning walk" });
  });
  it("reindexes all files", () => { expect(reindexMemory(dataRoot).indexed).toBe(2); });
  it("search is realm-scoped and matches content", () => {
    reindexMemory(dataRoot);
    expect(searchIndex(dataRoot, "business", "charts", 10).map(h => h.id)).toEqual(["a"]);
    expect(searchIndex(dataRoot, "business", "walk", 10)).toHaveLength(0);
  });

  it("finds a record by tag when the tag word is absent from the body", async () => {
    await rememberMemory({ dataRoot, realm: "business", body: "Villa shortlist for the relocation project",
      mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(6), tags: ["phuket", "thailand"] });
    reindexMemory(dataRoot);
    const hits = searchIndex(dataRoot, "business", "phuket", 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].tags).toContain("phuket");
  });

  it("shared-realm memories are searchable from any realm, but personal never leaks", () => {
    writeMemoryFile(dataRoot, { id: "c", created: "2026-06-03T00:00:00Z", tier: "archival", mtype: "semantic", realm: "shared", importance: 7, provenance: "user", tags: [], body: "the shared wifi password location" });
    reindexMemory(dataRoot);
    const hits = searchIndex(dataRoot, "business", "wifi", 5);
    expect(hits.some((h) => h.realm === "shared")).toBe(true);
    const leak = searchIndex(dataRoot, "business", "walk", 5);
    expect(leak.every((h) => h.realm !== "personal")).toBe(true);
  });
});
