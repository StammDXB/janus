// engine/test/memory-index.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeMemoryFile } from "../src/kernel/memory/record.js";
import { reindexMemory, searchIndex } from "../src/kernel/memory/index-db.js";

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
});
