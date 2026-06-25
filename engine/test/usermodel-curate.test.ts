// engine/test/usermodel-curate.test.ts
// TDD for P4 Task 3: self-curating updateUserModel (editEntry / retireEntry / deterministic retire-on-miss / governed ops).
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import {
  addEntry,
  readUserModel,
  upsertPredictionEntry,
  editEntry,
  retireEntry,
} from "../src/kernel/usermodel/model.js";
import { recordOutcome } from "../src/kernel/anticipation/events.js";
import { updateUserModel } from "../src/kernel/usermodel/update.js";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const T3 = "2026-01-03T00:00:00.000Z";
const T4 = "2026-01-04T00:00:00.000Z";

let roots: string[] = [];

function freshRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-curate-"));
  roots.push(d);
  return d;
}

afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

// ── 1. editEntry ─────────────────────────────────────────────────────────────

describe("editEntry", () => {
  it("test 1a — patches text and confidence, preserves hits/misses/id/createdAt", () => {
    const dataRoot = freshRoot();

    const orig = addEntry(
      dataRoot, "business",
      { section: "standard", text: "prefers async comms", confidence: 0.5, provenance: "observed" },
      T1,
    );

    const edited = editEntry(dataRoot, "business", orig.id, { text: "prefers async over sync comms", confidence: 0.9 }, T2);

    expect(edited.id).toBe(orig.id);
    expect(edited.text).toBe("prefers async over sync comms");
    expect(edited.confidence).toBeCloseTo(0.9, 5);
    expect(edited.hits).toBe(orig.hits);
    expect(edited.misses).toBe(orig.misses);
    expect(edited.createdAt).toBe(orig.createdAt);
    expect(edited.lastConfirmedAt).toBe(T2);

    // Persisted
    const model = readUserModel(dataRoot, "business");
    const found = model.entries.find((e) => e.id === orig.id);
    expect(found?.text).toBe("prefers async over sync comms");
    expect(found?.confidence).toBeCloseTo(0.9, 5);
  });

  it("test 1b — secret in new text throws before writing (nothing written)", () => {
    const dataRoot = freshRoot();
    const orig = addEntry(
      dataRoot, "business",
      { section: "standard", text: "prefers async comms", confidence: 0.5, provenance: "observed" },
      T1,
    );

    expect(() =>
      editEntry(dataRoot, "business", orig.id, { text: "my api key is sk-abcdefghijklmnop" }, T2),
    ).toThrow();

    // Nothing written: entry text unchanged
    const model = readUserModel(dataRoot, "business");
    const found = model.entries.find((e) => e.id === orig.id);
    expect(found?.text).toBe("prefers async comms");
  });

  it("test 1c — throws if id not found", () => {
    const dataRoot = freshRoot();
    expect(() =>
      editEntry(dataRoot, "business", "pre-nonexist", { text: "some text" }, T1),
    ).toThrow("not found");
  });
});

// ── 2. retireEntry ────────────────────────────────────────────────────────────

describe("retireEntry", () => {
  it("test 2a — removes a present entry (returns true, entry gone)", () => {
    const dataRoot = freshRoot();
    const entry = addEntry(
      dataRoot, "business",
      { section: "standard", text: "works best in mornings", confidence: 0.7, provenance: "stated" },
      T1,
    );

    const removed = retireEntry(dataRoot, "business", entry.id, T2);
    expect(removed).toBe(true);

    const model = readUserModel(dataRoot, "business");
    expect(model.entries.find((e) => e.id === entry.id)).toBeUndefined();
  });

  it("test 2b — returns false for absent id (no write)", () => {
    const dataRoot = freshRoot();
    addEntry(dataRoot, "business",
      { section: "standard", text: "works best in mornings", confidence: 0.7, provenance: "stated" },
      T1,
    );

    const result = retireEntry(dataRoot, "business", "pre-doesnotexist", T2);
    expect(result).toBe(false);
  });
});

// ── 3. Deterministic retire-on-miss ──────────────────────────────────────────

describe("deterministic retire-on-miss", () => {
  it("test 3 — prediction entry with misses>=3 and hits=0 is retired after updateUserModel", async () => {
    const dataRoot = freshRoot();

    // Seed a prediction entry via upsertPredictionEntry (section="prediction")
    const predId = "pred-retire-test";
    upsertPredictionEntry(
      dataRoot, "business",
      { id: predId, text: "will need Q4 budget review doc", confidence: 0.7, provenance: "observed" },
      T1,
    );

    // Record 3 miss outcomes (ts > T1 = model.updatedAt)
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T2);
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T3);
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T4);

    // Run updateUserModel with a no-op FakeAdapter
    const result = await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T4,
    });

    // Entry should be retired
    const model = readUserModel(dataRoot, "business");
    expect(model.entries.find((e) => e.id === predId)).toBeUndefined();
    expect(result.retired).toBe(1);
  });

  it("test 3b — prediction with misses=2, hits=0 is NOT retired (boundary: below threshold)", async () => {
    const dataRoot = freshRoot();

    const predId = "pred-boundary-2miss";
    upsertPredictionEntry(
      dataRoot, "business",
      { id: predId, text: "will need budget review next month", confidence: 0.7, provenance: "observed" },
      T1,
    );

    // Record exactly 2 miss outcomes
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T2);
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T3);

    await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T3,
    });

    // Entry should remain — 2 misses is below threshold
    const model = readUserModel(dataRoot, "business");
    expect(model.entries.find((e) => e.id === predId)).toBeDefined();
  });

  it("test 3c — prediction with misses=3, hits=1 is NOT retired (condition requires hits===0)", async () => {
    const dataRoot = freshRoot();

    const predId = "pred-boundary-3miss-1hit";
    upsertPredictionEntry(
      dataRoot, "business",
      { id: predId, text: "will need strategy doc in Q4", confidence: 0.7, provenance: "observed" },
      T1,
    );

    // Record 1 hit then 3 misses
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: true, verdict: "confirmed" }, T2);
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T3);
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T4);
    // Need a 5th timestamp for 3rd miss — reuse T4 (outcomes at same ts are fine; rescore processes all)
    recordOutcome(dataRoot, { predictionId: predId, realm: "business", ready: false, verdict: "ignored" }, T4);

    await updateUserModel({
      llm: new FakeAdapter("[]"),
      dataRoot,
      realm: "business",
      now: T4,
    });

    // Entry should remain — hits=1 prevents deterministic retire
    const model = readUserModel(dataRoot, "business");
    expect(model.entries.find((e) => e.id === predId)).toBeDefined();
  });
});

// ── 4. Governed edit op ───────────────────────────────────────────────────────

describe("governed edit op", () => {
  it("test 4 — fake returns edit op → entry confidence updated, result.edited===1", async () => {
    const dataRoot = freshRoot();

    const existing = addEntry(
      dataRoot, "business",
      { section: "standard", text: "prefers concise docs", confidence: 0.5, provenance: "observed" },
      T1,
    );

    const editOp = [{ op: "edit", id: existing.id, confidence: 0.9 }];
    const result = await updateUserModel({
      llm: new FakeAdapter(JSON.stringify(editOp)),
      dataRoot,
      realm: "business",
      now: T2,
    });

    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === existing.id);
    expect(entry?.confidence).toBeCloseTo(0.9, 5);
    expect(result.edited).toBe(1);
  });
});

// ── 5. Governed retire op ─────────────────────────────────────────────────────

describe("governed retire op", () => {
  it("test 5 — fake returns retire op → entry gone, result.retired counts it", async () => {
    const dataRoot = freshRoot();

    const existing = addEntry(
      dataRoot, "business",
      { section: "pattern", text: "prefers video calls for strategy", confidence: 0.6, provenance: "observed" },
      T1,
    );

    const retireOp = [{ op: "retire", id: existing.id }];
    const result = await updateUserModel({
      llm: new FakeAdapter(JSON.stringify(retireOp)),
      dataRoot,
      realm: "business",
      now: T2,
    });

    const model = readUserModel(dataRoot, "business");
    expect(model.entries.find((e) => e.id === existing.id)).toBeUndefined();
    expect(result.retired).toBe(1);
  });
});

// ── 6. Backward compat: bare add array (no op field) ─────────────────────────

describe("backward compatibility", () => {
  it("test 6 — bare additions array without op field still adds entries (result.added>=1)", async () => {
    const dataRoot = freshRoot();

    const bareArray = [
      { section: "standard", text: "prefers mornings for deep work", confidence: 0.6, provenance: "observed" },
    ];
    const result = await updateUserModel({
      llm: new FakeAdapter(JSON.stringify(bareArray)),
      dataRoot,
      realm: "business",
      now: T1,
    });

    const model = readUserModel(dataRoot, "business");
    const texts = model.entries.map((e) => e.text);
    expect(texts).toContain("prefers mornings for deep work");
    expect(result.added).toBeGreaterThanOrEqual(1);
  });
});

// ── 7. Edit with unknown id → skipped ────────────────────────────────────────

describe("unknown id edit", () => {
  it("test 7 — edit op with unknown id is skipped (no throw, edited===0)", async () => {
    const dataRoot = freshRoot();

    const editOp = [{ op: "edit", id: "pre-doesnotexist", confidence: 0.9 }];
    const result = await updateUserModel({
      llm: new FakeAdapter(JSON.stringify(editOp)),
      dataRoot,
      realm: "business",
      now: T1,
    });

    expect(result.edited).toBe(0);
    // Should not throw
  });
});
