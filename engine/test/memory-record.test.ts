// engine/test/memory-record.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { serializeMemory, parseMemory, writeMemoryFile, listMemoryFiles, makeId, type MemoryRecord } from "../src/kernel/memory/record.js";

const rec = (over: Partial<MemoryRecord> = {}): MemoryRecord => ({
  id: "2026-06-22-likes-plotly", created: "2026-06-22T10:00:00Z", tier: "archival",
  mtype: "semantic", realm: "business", importance: 7, provenance: "user",
  tags: ["prefs"], body: "The owner prefers bar charts over pie charts.", ...over,
});

describe("memory record", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-mem-")); initData(dataRoot); });

  it("round-trips serialize/parse", () => {
    const r = rec();
    const parsed = parseMemory(serializeMemory(r), r.id);
    expect(parsed.body).toBe(r.body);
    expect(parsed.importance).toBe(7);
    expect(parsed.tags).toEqual(["prefs"]);
    expect(parsed.realm).toBe("business");
  });

  it("writes and lists memory files in the right realm/tier", () => {
    const p = writeMemoryFile(dataRoot, rec());
    expect(p).toContain("/memory/business/archival/");
    expect(readFileSync(p, "utf8")).toContain("The owner prefers bar charts over pie charts.");
    expect(listMemoryFiles(dataRoot, "business", "archival")).toHaveLength(1);
  });

  it("makeId is deterministic", () => {
    expect(makeId("2026-06-22T10:00:00Z", "likes-plotly")).toBe("2026-06-22-likes-plotly");
  });

  it("init seeds the tiered memory dirs", () => {
    for (const realm of ["business", "personal", "shared"])
      for (const tier of ["core", "recall", "archival"])
        expect(existsSync(join(dataRoot, "memory", realm, tier))).toBe(true);
  });
});
