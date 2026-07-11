// engine/test/usermodel-predict.test.ts
// TDD for Task 3 Part B: governed predictNeeds function
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLedger } from "../src/kernel/control/ledger.js";
import { ANTICIPATION_PREDICTION } from "../src/kernel/anticipation/events.js";
import { predictNeeds } from "../src/kernel/usermodel/predict.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { initData } from "../src/cli/init.js";
import type { LLMPort } from "../src/kernel/model/port.js";

const NOW = "2026-06-25T10:00:00Z";

let roots: string[] = [];
function freshRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-predict-"));
  roots.push(d);
  initData(d);
  return d;
}

afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

describe("predictNeeds", () => {
  it("Test 1: returns 2 PredictedNeeds and records 2 ledger entries for a valid 2-element array", async () => {
    const dataRoot = freshRoot();
    const reply = JSON.stringify([
      { need: "Draft weekly report", kind: "report", confidence: 0.8, rationale: "Pattern from user model" },
      { need: "Check calendar", kind: "task", confidence: 0.6, rationale: "In-flight item" },
    ]);
    const llm = new FakeAdapter(reply);

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });

    expect(needs).toHaveLength(2);
    expect(needs[0]).toMatchObject({ need: "Draft weekly report", kind: "report", confidence: 0.8 });
    expect(needs[1]).toMatchObject({ need: "Check calendar", kind: "task", confidence: 0.6 });
    // Every result must have a predictionId
    expect(needs[0].predictionId).toMatch(/^pred-[0-9a-f]{8}$/);
    expect(needs[1].predictionId).toMatch(/^pred-[0-9a-f]{8}$/);

    const ledgerEntries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_PREDICTION);
    expect(ledgerEntries).toHaveLength(2);
  });

  it("Test 2: returns [] and records 0 ledger entries for garbage LLM output, does not throw", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter("sorry I cannot do that");

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });

    expect(needs).toEqual([]);
    const ledgerEntries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_PREDICTION);
    expect(ledgerEntries).toHaveLength(0);
  });

  it("Test 3: drops needs containing secrets, clean elements survive and are ledgered", async () => {
    const dataRoot = freshRoot();
    // sk-ABCD... matches the /\bsk-[A-Za-z0-9_\-]{8,}/ pattern in gate.ts
    const reply = JSON.stringify([
      { need: "sk-ABCD1234efgh5678ijkl is my API key", kind: "task", confidence: 0.5, rationale: "risky" },
      { need: "Prepare slide deck", kind: "presentation", confidence: 0.75, rationale: "next week meeting" },
    ]);
    const llm = new FakeAdapter(reply);

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });

    // Only the clean element survives
    expect(needs).toHaveLength(1);
    expect(needs[0].need).toBe("Prepare slide deck");

    const ledgerEntries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_PREDICTION);
    expect(ledgerEntries).toHaveLength(1);
  });

  it("Test 4: max:1 caps result to 1 even when LLM returns 3 elements", async () => {
    const dataRoot = freshRoot();
    const reply = JSON.stringify([
      { need: "Task A", kind: "task", confidence: 0.9, rationale: "first" },
      { need: "Task B", kind: "task", confidence: 0.7, rationale: "second" },
      { need: "Task C", kind: "task", confidence: 0.5, rationale: "third" },
    ]);
    const llm = new FakeAdapter(reply);

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW, max: 1 });

    expect(needs).toHaveLength(1);
    expect(needs[0].need).toBe("Task A");

    // The cap must also stop ledger recording — only 1 anticipation-prediction event recorded
    const entries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_PREDICTION);
    expect(entries).toHaveLength(1);
  });

  it("defaults missing kind to 'task'", async () => {
    const dataRoot = freshRoot();
    const reply = JSON.stringify([
      { need: "Review docs", confidence: 0.6, rationale: "needed" },
    ]);
    const llm = new FakeAdapter(reply);

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });

    expect(needs).toHaveLength(1);
    expect(needs[0].kind).toBe("task");
  });

  it("clamps confidence values outside [0,1]", async () => {
    const dataRoot = freshRoot();
    const reply = JSON.stringify([
      { need: "High conf task", kind: "task", confidence: 5.0, rationale: "oob" },
      { need: "Low conf task", kind: "task", confidence: -0.3, rationale: "negative" },
    ]);
    const llm = new FakeAdapter(reply);

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });

    expect(needs).toHaveLength(2);
    expect(needs[0].confidence).toBe(1);
    expect(needs[1].confidence).toBe(0);
  });

  it("skips elements with missing or empty need field", async () => {
    const dataRoot = freshRoot();
    const reply = JSON.stringify([
      { need: "", kind: "task", confidence: 0.5, rationale: "empty need" },
      { kind: "task", confidence: 0.5, rationale: "missing need" },
      { need: "Valid need", kind: "task", confidence: 0.7, rationale: "ok" },
    ]);
    const llm = new FakeAdapter(reply);

    const needs = await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });

    expect(needs).toHaveLength(1);
    expect(needs[0].need).toBe("Valid need");
  });

  it("declares task: 'predict' on the completion request", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter("[]");
    await predictNeeds({ llm, dataRoot, realm: "business", now: NOW });
    expect(llm.lastRequest?.task).toBe("predict");
  });

  it("Test CP-1: control-plane error (killswitch/budget) from llm.complete propagates — does NOT resolve to []", async () => {
    const dataRoot = freshRoot();
    // A throwing port simulates KillswitchEngagedError / BudgetExceededError thrown by the governed port
    const throwingStub: LLMPort = {
      complete: async () => { throw new Error("KillswitchEngagedError: paused"); },
    };

    await expect(
      predictNeeds({ llm: throwingStub, dataRoot, realm: "business", now: NOW }),
    ).rejects.toThrow();
  });
});
