// engine/test/memory-fixes.test.ts
// Regression tests for P2 fix wave (C2, I1+M1, I2, I3, I4, M3+M4)
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { retrieveMemory, compositeScore } from "../src/kernel/memory/retrieve.js";
import { writeMemoryFile, listMemoryFiles, parseMemory } from "../src/kernel/memory/record.js";
import { reindexMemory, searchIndex } from "../src/kernel/memory/index-db.js";
import { containsSecret } from "../src/kernel/memory/gate.js";
import { resolveRealm } from "../src/kernel/realm.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";

const NOW = "2026-06-22T10:00:00Z";

// ── C2: id collision resistance ───────────────────────────────────────────────

describe("C2 — distinct bodies produce distinct files", () => {
  let dataRoot: string;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-c2-"));
    initData(dataRoot);
  });

  it("two bodies with the same long prefix written at the same now both persist", async () => {
    const prefix = "a".repeat(50); // slug truncates to 40 chars — both share slug
    const body1 = prefix + " variant one";
    const body2 = prefix + " variant two";

    const r1 = await rememberMemory({ dataRoot, realm: "business", body: body1, mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(8) });
    const r2 = await rememberMemory({ dataRoot, realm: "business", body: body2, mtype: "semantic", provenance: "user", now: NOW, scorer: new StubScorer(8) });

    expect(r1.written).toBe(true);
    expect(r2.written).toBe(true);
    expect(r1.path).not.toBe(r2.path);

    const files = listMemoryFiles(dataRoot, "business", "archival");
    expect(files.length).toBeGreaterThanOrEqual(2);

    // Both bodies are retrievable
    const result = retrieveMemory(dataRoot, "business", "variant", NOW);
    const bodies = result.relevant.map((h) => h.body);
    expect(bodies.some((b) => b.includes("variant one"))).toBe(true);
    expect(bodies.some((b) => b.includes("variant two"))).toBe(true);
  });
});

// ── I1+M1: FTS5 operator crash ────────────────────────────────────────────────

describe("I1+M1 — searchIndex survives uppercase FTS5 operators in query", () => {
  let dataRoot: string;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-i1-"));
    initData(dataRoot);
    writeMemoryFile(dataRoot, {
      id: "budget-note",
      created: "2026-06-01T00:00:00Z",
      tier: "archival",
      mtype: "semantic",
      realm: "business",
      importance: 7,
      provenance: "user",
      tags: [],
      body: "The R and D budget is growing this year",
    });
    reindexMemory(dataRoot);
  });

  it("does not throw on 'R AND D budget' query", () => {
    expect(() => searchIndex(dataRoot, "business", "R AND D budget", 10)).not.toThrow();
  });

  it("does not throw on 'sales OR x' query", () => {
    expect(() => searchIndex(dataRoot, "business", "sales OR x", 10)).not.toThrow();
  });

  it("result is realm-scoped (personal realm returns nothing for business content)", () => {
    const hits = searchIndex(dataRoot, "personal", "R AND D budget", 10);
    expect(hits).toHaveLength(0);
  });

  it("returns relevant results for the 'R AND D budget' query in the correct realm", () => {
    const hits = searchIndex(dataRoot, "business", "R AND D budget", 10);
    expect(hits.length).toBeGreaterThan(0);
  });
});

// ── I2: recency clamp ─────────────────────────────────────────────────────────

describe("I2 — compositeScore is finite and sane when now is before created", () => {
  it("future-dated now (negative ageDays) yields composite score < 2", () => {
    const hit = {
      id: "x",
      realm: "business" as const,
      tier: "recall" as const,
      mtype: "semantic" as const,
      importance: 5,
      created: "2027-01-01T00:00:00Z", // created in the future relative to now
      body: "some fact",
      path: "/fake/path",
      bm25: -1.5,
    };
    const nowPast = "2026-06-01T00:00:00Z"; // earlier than created
    const score = compositeScore(hit, nowPast);
    expect(Number.isFinite(score)).toBe(true);
    expect(score).toBeLessThan(2);
    expect(score).toBeGreaterThan(0);
  });
});

// ── I3: containsSecret precision ──────────────────────────────────────────────

describe("I3 — containsSecret false positives eliminated", () => {
  it("etag hex string is NOT flagged as secret", () => {
    expect(containsSecret("etag d41d8cd98f00b204e9800998ecf8427e")).toBe(false);
  });

  it("long CamelCase identifier is NOT flagged as secret", () => {
    expect(containsSecret("ThisIsAVeryLongCamelCaseIdentifierUsedInCode")).toBe(false);
  });

  it("40-char git SHA in a sentence is NOT flagged as secret", () => {
    expect(containsSecret("commit abc123def456abc123def456abc123def456abcd was merged")).toBe(false);
  });

  it("sk- token IS flagged as secret", () => {
    expect(containsSecret("sk-ABCD1234efgh5678ijkl")).toBe(true);
  });

  it("AWS AKIA key IS flagged as secret", () => {
    expect(containsSecret("AKIAIOSFODNN7EXAMPLE")).toBe(true);
  });

  it("PEM header IS flagged as secret", () => {
    expect(containsSecret("-----BEGIN PRIVATE KEY-----")).toBe(true);
  });

  it("api_key=value IS flagged as secret", () => {
    expect(containsSecret("api_key=AbCd1234EfGh5678IjKl")).toBe(true);
  });
});

// ── I4: resolveRealm rejects shared ──────────────────────────────────────────

describe("I4 — resolveRealm rejects shared as an execution realm", () => {
  it("throws when realm is 'shared'", () => {
    expect(() => resolveRealm("shared")).toThrow();
  });

  it("still accepts business and personal", () => {
    expect(resolveRealm("business")).toBe("business");
    expect(resolveRealm("personal")).toBe("personal");
  });
});

// ── M3+M4: parseMemory enum validation ───────────────────────────────────────

describe("M3+M4 — parseMemory validates enums and tags", () => {
  it("throws on invalid tier value", () => {
    const bad = `---\nid: x\ncreated: 2026-06-22T10:00:00Z\ntier: INVALID\nmtype: semantic\nrealm: business\nimportance: 5\nprovenance: user\ntags: []\n---\nbody here`;
    expect(() => parseMemory(bad, "x")).toThrowError(/invalid tier/i);
  });

  it("throws on invalid mtype value", () => {
    const bad = `---\nid: x\ncreated: 2026-06-22T10:00:00Z\ntier: recall\nmtype: WRONG\nrealm: business\nimportance: 5\nprovenance: user\ntags: []\n---\nbody here`;
    expect(() => parseMemory(bad, "x")).toThrowError(/invalid mtype/i);
  });

  it("throws on malformed tags JSON", () => {
    const bad = `---\nid: x\ncreated: 2026-06-22T10:00:00Z\ntier: recall\nmtype: semantic\nrealm: business\nimportance: 5\nprovenance: user\ntags: not-json\n---\nbody here`;
    expect(() => parseMemory(bad, "x")).toThrowError(/invalid tags/i);
  });
});
