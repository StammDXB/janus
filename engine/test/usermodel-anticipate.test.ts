import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { initData } from "../src/cli/init.js";
import { runAnticipation } from "../src/kernel/usermodel/anticipate.js";
import { readLedger, verifyLedger } from "../src/kernel/control/ledger.js";
import { listOutbox } from "../src/kernel/control/outbox.js";
import type { LLMPort } from "../src/kernel/model/port.js";
import { ANTICIPATION_PREDICTION } from "../src/kernel/anticipation/events.js";
import { ANTICIPATION_PREPARED } from "../src/kernel/anticipation/events.js";
import { ANTICIPATION_RUN } from "../src/kernel/anticipation/events.js";

// Throwing port for control-plane error propagation tests
function makeThrowingPort(): LLMPort {
  return {
    complete: async () => { throw new Error("KillswitchEngagedError: paused"); },
  };
}

// Sequence adapter: each call returns the next reply in order.
class SeqAdapter implements LLMPort {
  private i = 0;
  constructor(private readonly replies: string[]) {}
  async complete(_req: unknown): Promise<{ text: string; model: string }> {
    const text = this.replies[Math.min(this.i++, this.replies.length - 1)];
    return { text, model: "fake" };
  }
}

let dataRoot: string;
const NOW = "2026-01-15T10:00:00.000Z";
const REALM = "business" as const;

beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "janus-anticipate-"));
  initData(dataRoot);
});

afterEach(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("runAnticipation", () => {
  it("end-to-end: predicted=1, preparedOutboxId is a string, ledger entries correct, verifyLedger ok", async () => {
    const need = "Draft the Q3 board update";
    const llm = new SeqAdapter([
      "[]", // updateUserModel additions (no new entries)
      JSON.stringify([{ need, kind: "doc", confidence: 0.9, rationale: "month-end" }]), // predictNeeds
      "Here is the drafted board update...", // prepareDeliverable
    ]);

    const result = await runAnticipation({ llm, dataRoot, realm: REALM, now: NOW });

    expect(result.predicted).toBe(1);
    expect(typeof result.preparedOutboxId).toBe("string");

    const entries = readLedger(dataRoot);
    const predEntries = entries.filter((e) => e.type === ANTICIPATION_PREDICTION);
    const prepEntries = entries.filter((e) => e.type === ANTICIPATION_PREPARED);
    const runEntries = entries.filter((e) => e.type === ANTICIPATION_RUN);

    expect(predEntries.length).toBeGreaterThanOrEqual(1);
    expect(prepEntries).toHaveLength(1);
    expect(runEntries).toHaveLength(1);

    const runEntry = runEntries[0];
    expect(runEntry.payload?.predicted).toBe(1);
    expect(runEntry.payload?.preparedOutboxId).toBe(result.preparedOutboxId);

    expect(verifyLedger(dataRoot).ok).toBe(true);

    const outboxItems = listOutbox(dataRoot, REALM);
    expect(outboxItems).toHaveLength(1);
    expect(outboxItems[0].status).toBe("draft");
  });

  it("zero needs: predicted=0, preparedOutboxId=null, 1 anticipation-run, no outbox item", async () => {
    const llm = new SeqAdapter([
      "[]", // updateUserModel additions
      "[]", // predictNeeds: empty array
    ]);

    const result = await runAnticipation({ llm, dataRoot, realm: REALM, now: NOW });

    expect(result.predicted).toBe(0);
    expect(result.preparedOutboxId).toBeNull();

    const runEntries = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_RUN);
    expect(runEntries).toHaveLength(1);
    expect(runEntries[0].payload?.preparedOutboxId).toBeNull();

    const outboxItems = listOutbox(dataRoot, REALM);
    expect(outboxItems).toHaveLength(0);
  });

  it("CP-1: control-plane error from llm.complete propagates — runAnticipation rejects, does NOT swallow", async () => {
    // A throwing port simulates KillswitchEngagedError / BudgetExceededError from the governed port.
    // runAnticipation must hard-abort (reject), not silently return a partial result.
    const throwingStub = makeThrowingPort();

    await expect(
      runAnticipation({ llm: throwingStub, dataRoot, realm: REALM, now: NOW }),
    ).rejects.toThrow();
  });
});
