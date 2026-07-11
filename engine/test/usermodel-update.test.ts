// engine/test/usermodel-update.test.ts
// TDD tests for updateUserModel — deterministic outcome rescoring + governed additions.
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { addEntry, readUserModel } from "../src/kernel/usermodel/model.js";
import { recordOutcome } from "../src/kernel/anticipation/events.js";
import { updateUserModel } from "../src/kernel/usermodel/update.js";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const T3 = "2026-01-03T00:00:00.000Z";

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), "janus-update-test-"));
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("updateUserModel", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = makeTmpDir();
  });

  it("test 1 — hit rescoring: ready:true outcome raises confidence and records a hit", async () => {
    // Seed a prediction entry at T1
    const seeded = addEntry(
      dataRoot, "business",
      { section: "prediction", text: "when month-end → needs the board update", confidence: 0.5, provenance: "observed" },
      T1,
    );

    // Record a ready:true outcome at T2 (strictly after T1 = updatedAt).
    // NOTE: the outcome is seeded with seeded.id ("pre-…") directly — this forces the id match
    // by construction. In production the id namespaces differ ("pred-…" vs "pre-…") and no match
    // occurs until Phase 4 reconciles them. This test verifies the rescoring MECHANISM, not the
    // production wiring.
    recordOutcome(dataRoot, { predictionId: seeded.id, realm: "business", ready: true, verdict: "accepted" }, T2);

    // Run updateUserModel at T3 with FakeAdapter returning []
    const result = await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T3,
    });

    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === seeded.id);

    expect(entry).toBeDefined();
    expect(entry!.confidence).toBeGreaterThan(0.5);
    expect(entry!.hits).toBe(1);
    expect(result.rescored).toBe(1);
  });

  it("test 2 — miss rescoring: ready:false outcome lowers confidence and records a miss", async () => {
    const seeded = addEntry(
      dataRoot, "business",
      { section: "prediction", text: "when quarter-end → needs the financial review", confidence: 0.5, provenance: "observed" },
      T1,
    );

    // Id forced to match by construction (see test 1 comment). Verifies the rescoring MECHANISM.
    recordOutcome(dataRoot, { predictionId: seeded.id, realm: "business", ready: false, verdict: "ignored" }, T2);

    const result = await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T3,
    });

    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === seeded.id);

    expect(entry).toBeDefined();
    expect(entry!.confidence).toBeLessThan(0.5);
    expect(entry!.misses).toBe(1);
    expect(result.rescored).toBe(1);
  });

  it("test 3 — additions: clean proposals are added, secret-tainted proposal is blocked", async () => {
    // Two clean proposals and one with a secret (sk- token pattern)
    const proposals = [
      { section: "pattern", text: "prefers async collaboration style", confidence: 0.7, provenance: "observed" },
      { section: "standard", text: "always uses TypeScript strict mode", confidence: 0.8, provenance: "stated" },
      // This should be blocked by containsSecret — sk- token pattern
      { section: "pattern", text: "api key is sk-abcdefghij12345", confidence: 0.5, provenance: "observed" },
    ];

    const result = await updateUserModel({
      llm: new FakeAdapter(JSON.stringify(proposals)),
      dataRoot,
      realm: "business",
      now: T1,
    });

    const model = readUserModel(dataRoot, "business");
    const texts = model.entries.map((e) => e.text);

    // Clean proposals present
    expect(texts).toContain("prefers async collaboration style");
    expect(texts).toContain("always uses TypeScript strict mode");

    // Secret-tainted proposal NOT present
    expect(texts).not.toContain("api key is sk-abcdefghij12345");

    // Only 2 genuine additions
    expect(result.added).toBe(2);
  });

  it("test 4 — garbage LLM response + deterministic rescore still runs", async () => {
    const seeded = addEntry(
      dataRoot, "business",
      { section: "prediction", text: "when sprint ends → needs retrospective notes", confidence: 0.5, provenance: "observed" },
      T1,
    );

    recordOutcome(dataRoot, { predictionId: seeded.id, realm: "business", ready: true, verdict: "accepted" }, T2);

    // Garbage LLM response — parseObjectArray returns []
    const result = await updateUserModel({
      llm: new FakeAdapter("not json at all"),
      dataRoot,
      realm: "business",
      now: T3,
    });

    // Does NOT throw
    expect(result.added).toBe(0);

    // Deterministic rescore still ran
    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === seeded.id);
    expect(entry!.hits).toBe(1);
    expect(result.rescored).toBe(1);
  });

  it("test 6 — idempotency: outcome with ts === model.updatedAt is NOT re-applied (strict ts > since filter)", async () => {
    // Seed a prediction entry at T1; addEntry sets model.updatedAt = T1
    const seeded = addEntry(
      dataRoot, "business",
      { section: "prediction", text: "when week-end → needs the standup notes", confidence: 0.5, provenance: "observed" },
      T1,
    );

    // Record outcome at exactly T1 (same timestamp as model.updatedAt — NOT strictly after)
    recordOutcome(dataRoot, { predictionId: seeded.id, realm: "business", ready: true, verdict: "accepted" }, T1);

    // updateUserModel at T2 with a no-op FakeAdapter
    const result = await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T2,
    });

    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === seeded.id);

    // Same-timestamp outcome must NOT be applied (ts > since, not >=)
    expect(result.rescored).toBe(0);
    expect(entry!.hits).toBe(0);
    expect(entry!.confidence).toBe(0.5);
  });

  it("declares task: 'curate' on the curation completion request", async () => {
    const llm = new FakeAdapter("[]");
    await updateUserModel({ llm, dataRoot, realm: "business", now: T1 });
    expect(llm.lastRequest?.task).toBe("curate");
  });

  it("test 5 — realm wall: outcome recorded under personal realm does NOT affect business model", async () => {
    // Seed a prediction in business realm
    const seeded = addEntry(
      dataRoot, "business",
      { section: "prediction", text: "when fiscal year ends → needs audit preparation", confidence: 0.5, provenance: "observed" },
      T1,
    );

    // Record outcome under PERSONAL realm but with the business entry's predictionId
    recordOutcome(dataRoot, { predictionId: seeded.id, realm: "personal", ready: true, verdict: "accepted" }, T2);

    const result = await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T3,
    });

    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === seeded.id);

    // Business entry untouched — outcome was for personal realm
    expect(entry!.hits).toBe(0);
    expect(entry!.confidence).toBe(0.5);
    expect(result.rescored).toBe(0);
  });
});
