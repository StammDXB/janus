// engine/test/memory-p1-task4.test.ts
// P1 Task 4: Memory reindex correctness + efficiency
// Tests for: (i) reflect prune + reindex, (ii) supersede single reindex correctness,
//            (iii) reindexMemory realm-match guard
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { reflectMemory } from "../src/kernel/memory/reflect.js";
import { supersedeMemory, findMemoryFile } from "../src/kernel/memory/correct.js";
import { reindexMemory, searchIndex } from "../src/kernel/memory/index-db.js";
import { retrieveMemory } from "../src/kernel/memory/retrieve.js";
import { writeMemoryFile } from "../src/kernel/memory/record.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import type { LLMPort } from "../src/kernel/model/port.js";

const NOW_RECENT = "2026-06-20T10:00:00Z";
// 31+ days later so recall files created at NOW_RECENT are decayed by reflect time
const NOW_REFLECT = "2026-07-25T10:00:00Z";

// ── (i) reflect prune → reindex ──────────────────────────────────────────────

describe("P1-T4(i) — reflect prune triggers reindex (no stale FTS entries)", () => {
  let dataRoot: string;

  beforeEach(async () => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-t4i-"));
    initData(dataRoot);
    // Plant an episodic recall entry that will be decayed when reflect runs
    await rememberMemory({
      dataRoot,
      realm: "business",
      body: "Client XYZ asked about pricing tiers in detail",
      mtype: "episodic",
      provenance: "agent",
      now: NOW_RECENT,
      scorer: new StubScorer(6),
    });
  });

  it("after reflect prunes a decayed recall file, the index no longer contains it", async () => {
    // Verify the entry IS in the index before reflect
    const hitsBeforeReflect = searchIndex(dataRoot, "business", "Client XYZ pricing tiers", 10);
    expect(hitsBeforeReflect.length).toBeGreaterThan(0);

    // Run reflect with LLM that returns a distilled lesson
    const llm: LLMPort = {
      complete: async () => ({
        text: "XYZ is price-sensitive and wants tier comparisons.",
        model: "fake",
      }),
    };
    const result = await reflectMemory({
      dataRoot,
      realm: "business",
      llm,
      now: NOW_REFLECT,
      scorer: new StubScorer(8),
    });

    // Must have pruned at least 1 file (the decayed episodic recall)
    expect(result.pruned).toBeGreaterThanOrEqual(1);

    // The pruned recall file must NOT be in the index anymore
    const hitsAfterReflect = searchIndex(dataRoot, "business", "Client XYZ pricing tiers", 10);
    const staleEntry = hitsAfterReflect.find((h) =>
      h.body.includes("Client XYZ asked about pricing tiers"),
    );
    expect(staleEntry).toBeUndefined();
  });
});

// ── (ii) supersede single reindex — correctness must not regress ──────────────

describe("P1-T4(ii) — supersede ends with new body in index, old body gone (single final reindex)", () => {
  let dataRoot: string;

  beforeEach(async () => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-t4ii-"));
    initData(dataRoot);
    await rememberMemory({
      dataRoot,
      realm: "business",
      body: "Acme contract renewal is due Q2 2026",
      mtype: "semantic",
      provenance: "user",
      now: NOW_RECENT,
      scorer: new StubScorer(9),
    });
  });

  it("index contains the correction body and NOT the old body after supersede", async () => {
    // Find the old record
    const seed = retrieveMemory(dataRoot, "business", "Acme contract renewal", NOW_RECENT);
    const oldHit = [...seed.core, ...seed.relevant].find((h) =>
      h.body.includes("Q2 2026"),
    );
    expect(oldHit).toBeDefined();
    const oldId = oldHit!.id;

    await supersedeMemory({
      dataRoot,
      realm: "business",
      id: oldId,
      newBody: "Acme contract renewal is due Q3 2026 (updated)",
      now: "2026-06-20T12:00:00Z",
      scorer: new StubScorer(9),
    });

    // Old file must be gone
    expect(findMemoryFile(dataRoot, "business", oldId)).toBeNull();

    // Index must have the correction and NOT the old body
    const hitsNew = searchIndex(dataRoot, "business", "Acme contract renewal", 10);
    const hasNew = hitsNew.some((h) => h.body.includes("Q3 2026 (updated)"));
    const hasOld = hitsNew.some((h) => h.body.includes("Q2 2026"));
    expect(hasNew).toBe(true);
    expect(hasOld).toBe(false);
  });
});

// ── (iii) reindexMemory realm-match guard ────────────────────────────────────

describe("P1-T4(iii) — reindexMemory skips file whose frontmatter realm ≠ directory realm", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-t4iii-"));
    initData(dataRoot);
  });

  it("misplaced file (frontmatter realm=personal placed in business dir) is not indexed under either realm", () => {
    // Write a legitimate business file
    writeMemoryFile(dataRoot, {
      id: "2026-06-20-legit-business",
      created: NOW_RECENT,
      tier: "archival",
      mtype: "semantic",
      realm: "business",
      importance: 7,
      provenance: "user",
      tags: [],
      body: "Legitimate business fact about revenue forecasting",
    });

    // Write a misplaced file — personal frontmatter in business/archival dir
    const misplacedDir = join(dataRoot, "memory", "business", "archival");
    mkdirSync(misplacedDir, { recursive: true });
    const misplacedPath = join(misplacedDir, "2026-06-20-misplaced-personal.md");
    writeFileSync(
      misplacedPath,
      [
        "---",
        "id: 2026-06-20-misplaced-personal",
        "created: 2026-06-20T10:00:00Z",
        "tier: archival",
        "mtype: semantic",
        "realm: personal",
        "importance: 5",
        "provenance: user",
        "tags: []",
        "---",
        "Personal secret about birthday plans",
      ].join("\n"),
    );

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    reindexMemory(dataRoot);

    // The misplaced file must NOT appear in the business index
    const businessHits = searchIndex(dataRoot, "business", "Personal secret birthday", 10);
    expect(businessHits.some((h) => h.body.includes("Personal secret"))).toBe(false);

    // The misplaced file must NOT appear in the personal index either
    const personalHits = searchIndex(dataRoot, "personal", "Personal secret birthday", 10);
    expect(personalHits.some((h) => h.body.includes("Personal secret"))).toBe(false);

    // console.warn must have been called for the misplaced file
    expect(warnSpy).toHaveBeenCalled();
    const warnCall = warnSpy.mock.calls.find((args) =>
      String(args[0]).includes("misplaced-personal"),
    );
    expect(warnCall).toBeDefined();

    warnSpy.mockRestore();

    // The legitimate business file IS indexed under business
    const legitHits = searchIndex(dataRoot, "business", "revenue forecasting", 10);
    expect(legitHits.some((h) => h.body.includes("revenue forecasting"))).toBe(true);
  });
});
