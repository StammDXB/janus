import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { readLedger, verifyLedger } from "../src/kernel/control/ledger.js";
import {
  recordPrediction, recordPrepared, recordSurfaced, recordOutcome,
  recordWorkOpen, recordWorkAdvanced,
  ANTICIPATION_PREDICTION, ANTICIPATION_OUTCOME,
} from "../src/kernel/anticipation/events.js";

const NOW = "2026-06-22T10:00:00Z";
let roots: string[] = [];
function freshRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-antev-"));
  roots.push(d);
  return d;
}
afterEach(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); roots = []; });

describe("anticipation events", () => {
  it("records a prediction as a verifiable ledger entry", () => {
    const root = freshRoot();
    recordPrediction(root, { predictionId: "p1", realm: "business", need: "weekly report", confidence: 0.8, kind: "report" }, NOW);
    const entries = readLedger(root);
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe(ANTICIPATION_PREDICTION);
    expect(entries[0].payload).toMatchObject({ predictionId: "p1", realm: "business", need: "weekly report", confidence: 0.8, kind: "report" });
    expect(verifyLedger(root).ok).toBe(true);
  });

  it("clamps confidence into 0..1", () => {
    const root = freshRoot();
    recordPrediction(root, { predictionId: "p2", realm: "business", need: "x", confidence: 9, kind: "k" }, NOW);
    expect((readLedger(root)[0].payload as { confidence: number }).confidence).toBe(1);
  });

  it("records prepared/surfaced/outcome/work events and keeps the chain intact", () => {
    const root = freshRoot();
    recordPrepared(root, { predictionId: "p1", realm: "business", outboxId: "o1" }, NOW);
    recordSurfaced(root, { predictionId: "p1", realm: "business", welcome: true }, NOW);
    recordOutcome(root, { predictionId: "p1", realm: "business", ready: true, verdict: "accepted", leadMs: 3_600_000 }, NOW);
    recordWorkOpen(root, { workItemId: "w1", realm: "business" }, NOW);
    recordWorkAdvanced(root, { workItemId: "w1", realm: "business" }, NOW);
    const entries = readLedger(root);
    expect(entries).toHaveLength(5);
    const outcome = entries.find((e) => e.type === ANTICIPATION_OUTCOME)!;
    expect(outcome.payload).toMatchObject({ ready: true, verdict: "accepted", leadMs: 3_600_000 });
    expect(verifyLedger(root).ok).toBe(true);
  });

  it("refuses a secret in free-text fields", () => {
    const root = freshRoot();
    expect(() => recordPrediction(root, { predictionId: "p3", realm: "business", need: "key sk-FAKEKEY0123456789abcd", confidence: 0.5, kind: "k" }, NOW)).toThrow(/secret/i);
    expect(readLedger(root)).toHaveLength(0);
  });

  it("refuses a non-business/personal realm", () => {
    const root = freshRoot();
    expect(() => recordOutcome(root, { realm: "shared", ready: true, verdict: "none" }, NOW)).toThrow(/realm/i);
  });
});
