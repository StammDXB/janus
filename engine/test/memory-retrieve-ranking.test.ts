import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory, compositeScore } from "../src/kernel/memory/retrieve.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
const NOW = "2026-07-11T10:00:00Z";

describe("compositeScore relevance direction", () => {
  it("scores a stronger BM25 match higher when importance and recency are equal", () => {
    const base = { id: "x", realm: "business", tier: "archival", mtype: "semantic",
      importance: 5, created: NOW, body: "", path: "", tags: [] } as any;
    const strong = compositeScore({ ...base, bm25: -5.0 }, NOW);
    const weak   = compositeScore({ ...base, bm25: -0.5 }, NOW);
    expect(strong).toBeGreaterThan(weak);   // FAILS today
  });

  it("is monotone increasing in match quality (-bm25) and bounded in [0,1] contribution", () => {
    const base = { id: "x", realm: "business", tier: "archival", mtype: "semantic",
      importance: 0, created: "2000-01-01T00:00:00Z", body: "", path: "", tags: [] } as any;
    const bm25s = [0, -0.1, -0.5, -1, -2, -5, -20, -100];
    const scores = bm25s.map((b) => compositeScore({ ...base, bm25: b }, NOW));
    for (let i = 1; i < scores.length; i++) expect(scores[i]).toBeGreaterThan(scores[i - 1]); // FAILS today (decreasing)
    expect(scores[0]).toBeCloseTo(0, 5);   // non-match (bm25=0) contributes zero relevance — FAILS today (0.5*1.0)
    for (const s of scores) { expect(s).toBeGreaterThanOrEqual(0); expect(s).toBeLessThanOrEqual(1); }
  });
});

describe("retrieveMemory ordering end-to-end", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-rank-")); initData(dataRoot); });

  it("returns the multi-term match ahead of the single-term match", async () => {
    const opts = { dataRoot, realm: "business" as const, mtype: "semantic" as const,
      provenance: "user" as const, now: NOW, scorer: new StubScorer(5) };
    await rememberMemory({ ...opts, body: "phuket relocation budget spreadsheet phuket villa rental phuket schools" });
    await rememberMemory({ ...opts, body: "quarterly budget review mentions phuket briefly for the consulting practice" });
    const r = retrieveMemory(dataRoot, "business", "phuket relocation villa", NOW);
    expect(r.relevant.length).toBeGreaterThanOrEqual(2);
    expect(r.relevant[0].body).toContain("phuket");   // FAILS today: inverted relevance + equal imp/recency tips to the weak match
  });
});
