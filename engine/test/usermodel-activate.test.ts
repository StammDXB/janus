// engine/test/usermodel-activate.test.ts
// TDD for P4 Task 1: reconcile prediction-id namespaces to activate dormant self-correction rescoring.
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { ANTICIPATION_PREDICTION, recordOutcome } from "../src/kernel/anticipation/events.js";
import { predictNeeds } from "../src/kernel/usermodel/predict.js";
import { updateUserModel } from "../src/kernel/usermodel/update.js";
import { upsertPredictionEntry, readUserModel, scoreEntry } from "../src/kernel/usermodel/model.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";
const T3 = "2026-01-03T00:00:00.000Z";

let roots: string[] = [];

function freshRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-activate-"));
  roots.push(d);
  initData(d);
  return d;
}

afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

describe("P4 Task 1 — namespace unification + rescoring activation", () => {
  it("Test 1 — id equality: predictNeeds entry.id equals ledger predictionId", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter(
      JSON.stringify([{ need: "Draft the Q3 board update", kind: "doc", confidence: 0.8, rationale: "month-end" }]),
    );

    await predictNeeds({ llm, dataRoot, realm: "business", now: T1 });

    // Read prediction entry from UserModel
    const model = readUserModel(dataRoot, "business");
    const predEntries = model.entries.filter((e) => e.section === "prediction");
    expect(predEntries).toHaveLength(1);
    const entry = predEntries[0];

    // Read the ledger predictionId from the anticipation-prediction event
    const ledger = readLedger(dataRoot);
    const ledgerEvent = ledger.find((e) => e.type === ANTICIPATION_PREDICTION);
    expect(ledgerEvent).toBeDefined();
    const ledgerPredictionId = ledgerEvent!.payload!.predictionId as string;

    // THE KEY ASSERTION: must be identical — no namespace mismatch
    expect(entry.id).toBe(ledgerPredictionId);
  });

  it("Test 2 — end-to-end activation: rescoring increments hits without hand-forced id", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter(
      JSON.stringify([{ need: "Draft the Q3 board update", kind: "doc", confidence: 0.8, rationale: "month-end" }]),
    );

    // Step 1: predict
    await predictNeeds({ llm, dataRoot, realm: "business", now: T1 });

    // Step 2: read ledger predictionId
    const ledger = readLedger(dataRoot);
    const predEvent = ledger.find((e) => e.type === ANTICIPATION_PREDICTION);
    expect(predEvent).toBeDefined();
    const predictionId = predEvent!.payload!.predictionId as string;

    // Step 3: record outcome using the ledger predictionId
    recordOutcome(dataRoot, { predictionId, realm: "business", ready: true, verdict: "accepted" }, T2);

    // Step 4: update UserModel
    await updateUserModel({ llm: new FakeAdapter("[]"), dataRoot, realm: "business", now: T3 });

    // Step 5: assert hits incremented and confidence increased
    const updated = readUserModel(dataRoot, "business");
    const entry = updated.entries.find((e) => e.id === predictionId);
    expect(entry).toBeDefined();
    expect(entry!.hits).toBe(1);
    expect(entry!.confidence).toBeGreaterThan(0.8);
  });

  it("Test 3 — upsert refresh preserves hits/misses", () => {
    const dataRoot = freshRoot();

    // Step 1: insert initial entry
    upsertPredictionEntry(
      dataRoot,
      "business",
      { id: "pred-00000001", text: "original text", confidence: 0.5, provenance: "observed" },
      T1,
    );

    // Step 2: score a hit
    scoreEntry(dataRoot, "business", "pred-00000001", "hit", T2);

    // Step 3: refresh via upsert
    upsertPredictionEntry(
      dataRoot,
      "business",
      { id: "pred-00000001", text: "updated text", confidence: 0.9, provenance: "stated" },
      T3,
    );

    // Step 4: verify
    const model = readUserModel(dataRoot, "business");
    const entry = model.entries.find((e) => e.id === "pred-00000001");
    expect(entry).toBeDefined();
    expect(entry!.hits).toBe(1);                              // preserved
    expect(entry!.text).toBe("updated text");                 // refreshed
    // confidence after hit = 0.5 + (1-0.5)*0.34 = 0.67; after upsert refresh should be exactly 0.9
    // The upsert sets confidence directly (clamped), so it should be exactly 0.9
    expect(entry!.confidence).toBeCloseTo(0.9, 5);
  });

  it("Test 4 — secret in text → throws before write", () => {
    const dataRoot = freshRoot();

    expect(() =>
      upsertPredictionEntry(
        dataRoot,
        "business",
        { id: "pred-secret", text: "my api key is sk-abcdefghijklmnop", confidence: 0.5, provenance: "observed" },
        T1,
      ),
    ).toThrow();

    const model = readUserModel(dataRoot, "business");
    const secretEntry = model.entries.find((e) => e.id === "pred-secret");
    expect(secretEntry).toBeUndefined();
  });
});
