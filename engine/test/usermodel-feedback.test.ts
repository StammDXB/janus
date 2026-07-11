// engine/test/usermodel-feedback.test.ts
// Tests for learnFromFeedback — outcome recording + governed nuance-extraction.
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompleteRequest, CompleteResult, LLMPort } from "../src/kernel/model/port.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { appendLedger } from "../src/kernel/control/ledger.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { readUserModel } from "../src/kernel/usermodel/model.js";
import { learnFromFeedback } from "../src/kernel/usermodel/feedback.js";
import { ANTICIPATION_OUTCOME, ANTICIPATION_PREPARED } from "../src/kernel/anticipation/events.js";

// ── Fixtures ──────────────────────────────────────────────────────────────────

const T1 = "2026-01-01T00:00:00.000Z";
const T2 = "2026-01-02T00:00:00.000Z";

function makeTmpDir(): string {
  return mkdtempSync(join(tmpdir(), "janus-feedback-test-"));
}

class ThrowAdapter implements LLMPort {
  async complete(_req: CompleteRequest): Promise<CompleteResult> {
    throw new Error("should not call LLM");
  }
}

function seedPrepared(dataRoot: string, now: string): void {
  appendLedger(dataRoot, {
    type: ANTICIPATION_PREPARED,
    detail: "business: prepared out-1 for pred-abc123",
    autonomyLevel: "AUTO",
    payload: { predictionId: "pred-abc123", realm: "business", outboxId: "out-1", preparedAt: now },
  }, now);
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("learnFromFeedback", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = makeTmpDir();
  });

  it("test 1 — thumbs down + why → records outcome + learns nuance", async () => {
    seedPrepared(dataRoot, T1);

    const addOp = { op: "add", section: "standard", text: "prefers a warm, direct tone in board updates", confidence: 0.7 };
    const llm = new FakeAdapter(JSON.stringify([addOp]));

    const result = await learnFromFeedback({
      llm,
      dataRoot,
      realm: "business",
      up: false,
      why: "tone too formal, be warmer",
      context: "user: draft board update\nassistant: here's a formal version",
      now: T2,
    });

    // Outcome recorded
    expect(result.outcomeRecorded).toBe(true);
    const ledger = readLedger(dataRoot);
    const outcomeEntry = ledger.find((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomeEntry).toBeDefined();
    expect(outcomeEntry!.payload?.verdict).toBe("edited");
    expect(outcomeEntry!.payload?.ready).toBe(false);

    // Nuance learned
    const model = readUserModel(dataRoot, "business");
    const texts = model.entries.map((e) => e.text);
    expect(texts.some((t) => t.includes("warm") || t.includes("direct"))).toBe(true);
    expect(result.learned).toBe(1);
  });

  it("test 2 — thumbs up + empty why → accepted outcome + NO model call", async () => {
    seedPrepared(dataRoot, T1);

    const result = await learnFromFeedback({
      llm: new ThrowAdapter(),
      dataRoot,
      realm: "business",
      up: true,
      why: "",
      context: "user: hello\nassistant: hi",
      now: T2,
    });

    // Outcome recorded with verdict "accepted"
    expect(result.outcomeRecorded).toBe(true);
    const ledger = readLedger(dataRoot);
    const outcomeEntry = ledger.find((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomeEntry).toBeDefined();
    expect(outcomeEntry!.payload?.verdict).toBe("accepted");
    expect(outcomeEntry!.payload?.ready).toBe(true);

    // No learning (no LLM call)
    expect(result.learned).toBe(0);
    const model = readUserModel(dataRoot, "business");
    const stanPat = model.entries.filter((e) => e.section === "standard" || e.section === "pattern");
    expect(stanPat).toHaveLength(0);
  });

  it("test 3 — secret in op text → dropped, not added", async () => {
    seedPrepared(dataRoot, T1);

    const secretOp = { op: "add", section: "standard", text: "api key is sk-abcdefghij12345", confidence: 0.5 };
    const llm = new FakeAdapter(JSON.stringify([secretOp]));

    const result = await learnFromFeedback({
      llm,
      dataRoot,
      realm: "business",
      up: false,
      why: "some feedback",
      context: "user: test\nassistant: test reply",
      now: T2,
    });

    // Secret op was dropped
    expect(result.learned).toBe(0);
    const model = readUserModel(dataRoot, "business");
    const texts = model.entries.map((e) => e.text);
    expect(texts).not.toContain("api key is sk-abcdefghij12345");
  });

  it("test 4 — no prepared event → outcomeRecorded false; learning still happens", async () => {
    // Do NOT seed any prepared event
    const addOp = { op: "add", section: "standard", text: "prefers concise bullet points", confidence: 0.6 };
    const llm = new FakeAdapter(JSON.stringify([addOp]));

    const result = await learnFromFeedback({
      llm,
      dataRoot,
      realm: "business",
      up: false,
      why: "please use bullet points",
      context: "user: summarize\nassistant: here is prose",
      now: T2,
    });

    expect(result.outcomeRecorded).toBe(false);
    expect(result.learned).toBe(1);
    const model = readUserModel(dataRoot, "business");
    const texts = model.entries.map((e) => e.text);
    expect(texts).toContain("prefers concise bullet points");
  });

  it("declares task: 'feedback' on the nuance-learning completion request", async () => {
    seedPrepared(dataRoot, T1);
    const addOp = { op: "add", section: "standard", text: "prefers a warm, direct tone in board updates", confidence: 0.7 };
    const llm = new FakeAdapter(JSON.stringify([addOp]));

    await learnFromFeedback({
      llm,
      dataRoot,
      realm: "business",
      up: false,
      why: "tone too formal, be warmer",
      context: "user: draft board update\nassistant: here's a formal version",
      now: T2,
    });

    expect(llm.lastRequest?.task).toBe("feedback");
  });

  it("test 5 — retire op and wrong section op → filtered out", async () => {
    const retireOp = { op: "retire", section: "standard", id: "sta-abc" };
    const predictionOp = { op: "add", section: "prediction", text: "predict x", confidence: 0.5 };
    const llm = new FakeAdapter(JSON.stringify([retireOp, predictionOp]));

    const result = await learnFromFeedback({
      llm,
      dataRoot,
      realm: "business",
      up: false,
      why: "feedback",
      context: "user: q\nassistant: a",
      now: T2,
    });

    // Retire is banned; prediction section is banned — nothing learned
    expect(result.learned).toBe(0);
    const model = readUserModel(dataRoot, "business");
    expect(model.entries).toHaveLength(0);
  });
});
