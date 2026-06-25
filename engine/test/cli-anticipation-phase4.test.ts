import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { initData } from "../src/cli/init.js";
import { buildProgram, formatBrief, chatStartHint } from "../src/cli/janus.js";
import { upsertPredictionEntry } from "../src/kernel/usermodel/model.js";
import { draftToOutbox } from "../src/kernel/control/outbox.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import { ANTICIPATION_SURFACED, ANTICIPATION_OUTCOME } from "../src/kernel/anticipation/events.js";

const NOW = "2026-06-25T10:00:00.000Z";
let dataRoot: string;

beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "janus-p4t6-"));
  initData(dataRoot);
});

afterEach(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

function captureLog(fn: () => Promise<void>): Promise<string> {
  return new Promise(async (resolve, reject) => {
    const lines: string[] = [];
    const orig = console.log;
    console.log = (...args: unknown[]) => lines.push(args.map(String).join(" "));
    try {
      await fn();
      resolve(lines.join("\n"));
    } catch (err) {
      reject(err);
    } finally {
      console.log = orig;
    }
  });
}

describe("janus brief", () => {
  it("shows readiness + tray + prediction when items exist, records 1 surfaced event", async () => {
    // Seed a tray item (draft outbox)
    draftToOutbox(dataRoot, "business", { kind: "report", title: "Weekly Status Report", body: "Draft content here" }, NOW);
    // Seed a high-confidence prediction entry
    upsertPredictionEntry(dataRoot, "business", {
      id: "pred-test-abc1",
      text: "Lucas needs a meeting prep brief",
      confidence: 0.85,
      provenance: "observed",
    }, NOW);

    const output = await captureLog(() =>
      buildProgram().parseAsync(["node", "janus", "brief", "--realm", "business", "--data", dataRoot])
    );

    expect(output).toMatch(/Readiness:/);
    expect(output).toContain("Weekly Status Report");
    expect(output).toContain("Lucas needs a meeting prep brief");
    expect(output).toMatch(/conf \d+%/);

    const surfaced = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0].payload?.welcome).toBe(false);
  });

  it("shows nothing-prepared message and records NO surfaced event when realm is empty", async () => {
    const output = await captureLog(() =>
      buildProgram().parseAsync(["node", "janus", "brief", "--realm", "business", "--data", dataRoot])
    );

    expect(output).toContain("Nothing prepared or anticipated right now.");

    const surfaced = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toHaveLength(0);
  });

  // Cross-phase regression guard (not P4-T6-specific): janus outcome --missed was introduced in P4-T2.
  it("janus outcome --missed records 1 anticipation-outcome", async () => {
    const output = await captureLog(() =>
      buildProgram().parseAsync(["node", "janus", "outcome", "--realm", "business", "--missed", "--data", dataRoot])
    );

    expect(output).toMatch(/outcome recorded/);
    const outcomes = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_OUTCOME);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].payload?.ready).toBe(false);
  });
});

describe("formatBrief (unit)", () => {
  it("returns empty-message line when no items", () => {
    const lines = formatBrief({ readiness: null, items: [] });
    expect(lines.some((l) => l.includes("Nothing prepared"))).toBe(true);
  });

  it("includes tray and prediction sections when both kinds present", () => {
    const lines = formatBrief({
      readiness: 0.75,
      items: [
        { kind: "tray", id: "t1", title: "Tray Item A" },
        { kind: "prediction", id: "p1", title: "Predicted Need B", confidence: 0.9 },
      ],
    });
    const out = lines.join("\n");
    expect(out).toContain("75%");
    expect(out).toContain("Tray Item A");
    expect(out).toContain("Predicted Need B");
    expect(out).toContain("conf 90%");
  });
});

// ── chatStartHint (P4-T6 silence discipline) ────────────────────────────────
// Tests both spec properties:
//   1. hint line is returned (non-null) when items exist
//   2. ZERO ANTICIPATION_SURFACED events are recorded (silence discipline)
describe("chatStartHint (unit)", () => {
  it("returns null and records no surfaced event when brief is empty", () => {
    const hint = chatStartHint(dataRoot, "business", NOW);
    expect(hint).toBeNull();
    const surfaced = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toHaveLength(0);
  });

  it("returns a non-null dim hint line when items exist, and records ZERO surfaced events", () => {
    // Seed a tray item so the brief is non-empty
    draftToOutbox(dataRoot, "business", { kind: "email", title: "Pending Approval Draft", body: "Body" }, NOW);

    const hint = chatStartHint(dataRoot, "business", NOW);

    // Hint must be a non-empty string mentioning the item count
    expect(hint).not.toBeNull();
    expect(typeof hint).toBe("string");
    expect(hint!.length).toBeGreaterThan(0);
    expect(hint).toMatch(/1 thing/);

    // Silence discipline: chat-start hint MUST NOT record a surfaced event
    const surfaced = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toHaveLength(0);
  });

  it("returns non-null hint when prediction entry exists above min-confidence", () => {
    upsertPredictionEntry(dataRoot, "business", {
      id: "pred-hint-test-01",
      text: "Prepare weekly readout",
      confidence: 0.75,
      provenance: "observed",
    }, NOW);

    const hint = chatStartHint(dataRoot, "business", NOW);
    expect(hint).not.toBeNull();
    expect(hint).toMatch(/1 thing/);

    // Silence discipline preserved
    const surfaced = readLedger(dataRoot).filter((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toHaveLength(0);
  });
});
