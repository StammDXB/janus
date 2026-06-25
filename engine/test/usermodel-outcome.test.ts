import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { recordApprovalOutcome, recordManualOutcome } from "../src/kernel/usermodel/outcome.js";
import { recordPrepared, ANTICIPATION_OUTCOME, ANTICIPATION_PREPARED } from "../src/kernel/anticipation/events.js";
import { readLedger, appendLedger } from "../src/kernel/control/ledger.js";

const T1 = "2026-06-25T10:00:00.000Z";
const T2 = "2026-06-25T11:00:00.000Z"; // 3600000 ms after T1

let roots: string[] = [];
function freshRoot(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-outcome-"));
  roots.push(d);
  return d;
}
afterEach(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  roots = [];
});

describe("recordApprovalOutcome", () => {
  it("finds the prepared event and records an accepted outcome, returning predictionId", () => {
    const root = freshRoot();
    recordPrepared(root, { predictionId: "pred-aaaa1111", realm: "business", outboxId: "2026-06-25-abcd1234" }, T1);
    const pid = recordApprovalOutcome(root, "business", "2026-06-25-abcd1234", T2);

    expect(pid).toBe("pred-aaaa1111");

    const entries = readLedger(root);
    const outcomes = entries.filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].payload).toMatchObject({
      ready: true,
      verdict: "accepted",
      predictionId: "pred-aaaa1111",
      leadMs: Date.parse(T2) - Date.parse(T1),
    });
  });

  it("returns null and records nothing when outboxId does not match", () => {
    const root = freshRoot();
    recordPrepared(root, { predictionId: "pred-aaaa1111", realm: "business", outboxId: "2026-06-25-abcd1234" }, T1);
    const pid = recordApprovalOutcome(root, "business", "nonexistent", T2);

    expect(pid).toBeNull();

    const outcomes = readLedger(root).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(0);
  });

  it("enforces realm wall — prepared under personal is not matched by business lookup", () => {
    const root = freshRoot();
    recordPrepared(root, { predictionId: "pred-personal", realm: "personal", outboxId: "2026-06-25-abcd1234" }, T1);
    const pid = recordApprovalOutcome(root, "business", "2026-06-25-abcd1234", T2);

    expect(pid).toBeNull();

    const outcomes = readLedger(root).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(0);
  });

  it("two prepared events for the same outboxId — records outcome for the latest (highest ts)", () => {
    const root = freshRoot();
    const T_EARLY = "2026-06-25T09:00:00.000Z";
    const T_LATER = "2026-06-25T09:30:00.000Z";
    recordPrepared(root, { predictionId: "pred-first", realm: "business", outboxId: "2026-06-25-multi" }, T_EARLY);
    recordPrepared(root, { predictionId: "pred-second", realm: "business", outboxId: "2026-06-25-multi" }, T_LATER);
    const pid = recordApprovalOutcome(root, "business", "2026-06-25-multi", T2);

    expect(pid).toBe("pred-second");

    const outcomes = readLedger(root).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].payload?.predictionId).toBe("pred-second");
  });

  it("prepared event with no predictionId returns null and records nothing (fix #1)", () => {
    const root = freshRoot();
    // Write a raw prepared event omitting predictionId to simulate a malformed event
    appendLedger(root, {
      type: ANTICIPATION_PREPARED,
      detail: "business: prepared 2026-06-25-nopred for (none)",
      payload: { realm: "business", outboxId: "2026-06-25-nopred", preparedAt: T1 },
    }, T1);
    const pid = recordApprovalOutcome(root, "business", "2026-06-25-nopred", T2);

    expect(pid).toBeNull();

    const outcomes = readLedger(root).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(0);
  });
});

describe("recordManualOutcome", () => {
  it("records a miss outcome with no predictionId", () => {
    const root = freshRoot();
    recordManualOutcome(root, "business", { ready: false, verdict: "ignored" }, T1);

    const outcomes = readLedger(root).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].payload).toMatchObject({
      ready: false,
      verdict: "ignored",
      predictionId: null,
    });
  });

  it("records an edited outcome with a known predictionId", () => {
    const root = freshRoot();
    recordManualOutcome(
      root,
      "business",
      { predictionId: "pred-xyz", ready: true, verdict: "edited", leadMs: 5000 },
      T1,
    );

    const outcomes = readLedger(root).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].payload).toMatchObject({
      ready: true,
      verdict: "edited",
      predictionId: "pred-xyz",
      leadMs: 5000,
    });
  });
});
