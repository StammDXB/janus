import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { initData } from "../src/cli/init.js";
import { prepareDeliverable } from "../src/kernel/usermodel/prepare.js";
import { listOutbox } from "../src/kernel/control/outbox.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { ANTICIPATION_PREPARED } from "../src/kernel/anticipation/events.js";
import type { PredictedNeed } from "../src/kernel/usermodel/predict.js";

const NOW = "2026-06-25T10:00:00Z";
const REALM = "business" as const;

const SAMPLE_NEED: PredictedNeed = {
  need: "Draft the Q3 board update",
  kind: "doc",
  confidence: 0.8,
  rationale: "Lucas typically prepares board updates at quarter-end",
  predictionId: "pred-abc12345",
};

// A string that triggers containsSecret (AKIA... pattern from gate.ts)
const SECRET_BODY = "AKIAIOSFODNN7EXAMPLE is my AWS key";

// FakeAdapter that returns the SECRET_BODY
class SecretFakeAdapter extends FakeAdapter {
  constructor() { super(SECRET_BODY); }
}

let roots: string[] = [];
function freshRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-prepare-"));
  roots.push(d);
  initData(d);
  return d;
}

afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

describe("prepareDeliverable", () => {
  it("Test 1: happy path — returns outboxId, writes draft item, records prepared event", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter("This is the actual board update content for Q3.");

    const result = await prepareDeliverable({ llm, dataRoot, realm: REALM, need: SAMPLE_NEED, now: NOW });

    expect(result).toHaveProperty("outboxId");
    expect(result).not.toHaveProperty("skipped");

    const items = listOutbox(dataRoot, REALM);
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe("draft");

    const outboxId = (result as { outboxId: string }).outboxId;
    expect(items[0].id).toBe(outboxId);

    const preparedEntries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_PREPARED);
    expect(preparedEntries).toHaveLength(1);

    const payload = preparedEntries[0].payload as Record<string, unknown>;
    expect(payload["predictionId"]).toBe(SAMPLE_NEED.predictionId);
    expect(payload["outboxId"]).toBe(outboxId);
  });

  it("Test 2: secret body — returns skipped, writes nothing, records nothing", async () => {
    const dataRoot = freshRoot();
    const llm = new SecretFakeAdapter();

    const result = await prepareDeliverable({ llm, dataRoot, realm: REALM, need: SAMPLE_NEED, now: NOW });

    expect(result).toHaveProperty("skipped");
    expect(result).not.toHaveProperty("outboxId");

    const items = listOutbox(dataRoot, REALM);
    expect(items).toHaveLength(0);

    const preparedEntries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_PREPARED);
    expect(preparedEntries).toHaveLength(0);
  });

  it("Test 3: long need title is truncated to exactly 80 chars ending with '...'", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter("Full deliverable content here.");

    const longNeed: PredictedNeed = {
      ...SAMPLE_NEED,
      need: "A".repeat(90), // 90 chars — well above the 80-char truncation threshold
    };

    const result = await prepareDeliverable({ llm, dataRoot, realm: REALM, need: longNeed, now: NOW });

    expect(result).toHaveProperty("outboxId");

    const items = listOutbox(dataRoot, REALM);
    expect(items).toHaveLength(1);

    const expectedTitle = "A".repeat(77) + "...";
    expect(items[0].title).toBe(expectedTitle);
    expect(items[0].title.length).toBe(80);
  });

  it("declares task: 'prepare' on the completion request", async () => {
    const dataRoot = freshRoot();
    const llm = new FakeAdapter("Full deliverable content here.");
    await prepareDeliverable({ llm, dataRoot, realm: REALM, need: SAMPLE_NEED, now: NOW });
    expect(llm.lastRequest?.task).toBe("prepare");
  });
});
