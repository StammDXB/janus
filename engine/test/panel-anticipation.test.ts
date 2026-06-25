// engine/test/panel-anticipation.test.ts
// TDD tests for P4-T5: anticipation flight-deck, feedback action, silence discipline.
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompleteRequest, CompleteResult, LLMPort } from "../src/kernel/model/port.js";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { defaultBaselinePath } from "../src/kernel/eval/baseline.js";
import { draftToOutbox } from "../src/kernel/control/outbox.js";
import { addEntry, readUserModel } from "../src/kernel/usermodel/model.js";
import { appendLedger, readLedger } from "../src/kernel/control/ledger.js";
import { ANTICIPATION_SURFACED, ANTICIPATION_PREPARED } from "../src/kernel/anticipation/events.js";
import { buildBrief } from "../src/kernel/usermodel/brief.js";
import { gatherPanelData } from "../src/kernel/panel/data.js";
import { runPanelAction, KNOWN_ACTIONS } from "../src/kernel/panel/actions.js";
import { recordOutcome, ANTICIPATION_OUTCOME } from "../src/kernel/anticipation/events.js";
import { KillswitchEngagedError } from "../src/kernel/control/killswitch.js";

const NOW = "2026-06-25T10:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-anticipation-"));
  initData(d);
  return d;
}

function makePanelArgs(dataRoot: string, name: string, args: Record<string, unknown>) {
  return {
    dataRoot,
    realm: "business" as const,
    repoRoot: dataRoot,
    baselinePath: defaultBaselinePath(),
    name,
    args,
    now: NOW,
    llm: new FakeAdapter("[]"),
    auditorLlm: new FakeAdapter('{"verdict":"PASS"}'),
  };
}

// ── buildBrief ────────────────────────────────────────────────────────────────

describe("buildBrief", () => {
  let d: string;

  beforeEach(() => { d = makeScratch(); });

  it("returns readiness null and empty items when no data", () => {
    const brief = buildBrief(d, "business", NOW);
    expect(brief.readiness).toBeNull();
    expect(brief.items).toHaveLength(0);
  });

  it("includes draft outbox items as tray kind", () => {
    const item = draftToOutbox(d, "business", { kind: "note", title: "Test note", body: "body" }, NOW);
    const brief = buildBrief(d, "business", NOW);
    const tray = brief.items.filter((i) => i.kind === "tray");
    expect(tray).toHaveLength(1);
    expect(tray[0].id).toBe(item.id);
    expect(tray[0].outboxId).toBe(item.id);
    expect(tray[0].title).toBe("Test note");
  });

  it("filters predictions below minConfidence threshold", () => {
    // Add a high-confidence prediction (should appear)
    addEntry(d, "business", { section: "prediction", text: "Lucas will need report", confidence: 0.8, provenance: "observed" }, NOW);
    // Add a low-confidence prediction (should be filtered at default 0.6)
    addEntry(d, "business", { section: "prediction", text: "Lucas may need meeting notes", confidence: 0.4, provenance: "observed" }, NOW);

    const brief = buildBrief(d, "business", NOW);
    const preds = brief.items.filter((i) => i.kind === "prediction");
    expect(preds).toHaveLength(1);
    expect(preds[0].title).toBe("Lucas will need report");
    expect(preds[0].confidence).toBe(0.8);
  });

  it("respects custom minConfidence option", () => {
    addEntry(d, "business", { section: "prediction", text: "high conf", confidence: 0.9, provenance: "observed" }, NOW);
    addEntry(d, "business", { section: "prediction", text: "mid conf", confidence: 0.7, provenance: "observed" }, NOW);

    const brief = buildBrief(d, "business", NOW, { minConfidence: 0.8 });
    const preds = brief.items.filter((i) => i.kind === "prediction");
    expect(preds).toHaveLength(1);
    expect(preds[0].title).toBe("high conf");
  });

  it("sorts predictions by confidence descending", () => {
    addEntry(d, "business", { section: "prediction", text: "low", confidence: 0.65, provenance: "observed" }, NOW);
    addEntry(d, "business", { section: "prediction", text: "high", confidence: 0.95, provenance: "observed" }, NOW);
    addEntry(d, "business", { section: "prediction", text: "mid", confidence: 0.75, provenance: "observed" }, NOW);

    const brief = buildBrief(d, "business", NOW);
    const preds = brief.items.filter((i) => i.kind === "prediction");
    expect(preds[0].confidence).toBeGreaterThanOrEqual(preds[1].confidence!);
    expect(preds[1].confidence).toBeGreaterThanOrEqual(preds[2].confidence!);
  });

  it("caps predictions at max (default 5)", () => {
    for (let i = 0; i < 8; i++) {
      addEntry(d, "business", { section: "prediction", text: `prediction ${i}`, confidence: 0.7 + i * 0.01, provenance: "observed" }, NOW);
    }
    const brief = buildBrief(d, "business", NOW);
    const preds = brief.items.filter((i) => i.kind === "prediction");
    expect(preds).toHaveLength(5);
  });

  it("puts tray items first then predictions", () => {
    draftToOutbox(d, "business", { kind: "note", title: "Tray item", body: "body" }, NOW);
    addEntry(d, "business", { section: "prediction", text: "a prediction", confidence: 0.8, provenance: "observed" }, NOW);

    const brief = buildBrief(d, "business", NOW);
    expect(brief.items[0].kind).toBe("tray");
    expect(brief.items[1].kind).toBe("prediction");
  });

  it("does NOT cap tray items", () => {
    for (let i = 0; i < 8; i++) {
      draftToOutbox(d, "business", { kind: "note", title: `item ${i}`, body: "b" }, `2026-06-25T10:0${i}:00Z`);
    }
    const brief = buildBrief(d, "business", NOW);
    const tray = brief.items.filter((i) => i.kind === "tray");
    expect(tray).toHaveLength(8);
  });

  it("readiness is realm-scoped: business brief reflects only business outcomes", () => {
    // Business: 1 ready outcome → readiness 1.0
    recordOutcome(d, { realm: "business", ready: true, verdict: "accepted" }, NOW);
    // Personal: 1 missed outcome — must NOT affect the business brief's readiness
    recordOutcome(d, { realm: "personal", ready: false, verdict: "ignored" }, NOW);

    const businessBrief = buildBrief(d, "business", NOW);
    // Business has 1 ready of 1 need → readiness 1.0
    expect(businessBrief.readiness).toBeCloseTo(1.0);

    const personalBrief = buildBrief(d, "personal", NOW);
    // Personal has 0 ready of 1 need → readiness 0.0
    expect(personalBrief.readiness).toBeCloseTo(0.0);
  });
});

// ── gatherPanelData includes anticipation ──────────────────────────────────────

describe("gatherPanelData anticipation", () => {
  let d: string;

  beforeEach(() => { d = makeScratch(); });

  it("data.anticipation exists and has readiness and items", async () => {
    const data = await gatherPanelData(d, NOW, "business");
    expect(data.anticipation).toBeDefined();
    expect(data.anticipation.items).toBeInstanceOf(Array);
    // readiness is null when no anticipation events — just check it is null or number
    expect(data.anticipation.readiness === null || typeof data.anticipation.readiness === "number").toBe(true);
  });

  it("tray items appear in anticipation when outbox has drafts", async () => {
    draftToOutbox(d, "business", { kind: "note", title: "Panel tray item", body: "body" }, NOW);
    const data = await gatherPanelData(d, NOW, "business");
    const tray = data.anticipation.items.filter((i) => i.kind === "tray");
    expect(tray.length).toBeGreaterThanOrEqual(1);
    expect(tray[0].title).toBe("Panel tray item");
  });
});

// ── feedback action ────────────────────────────────────────────────────────────

describe("feedback panel action", () => {
  let d: string;

  beforeEach(() => { d = makeScratch(); });

  it("up:true with outboxId records approval outcome + surfaced welcome + ok:true", async () => {
    // Seed a prepared event so recordApprovalOutcome can find it
    const item = draftToOutbox(d, "business", { kind: "note", title: "For approval", body: "body" }, NOW);
    appendLedger(d, {
      type: ANTICIPATION_PREPARED,
      detail: `business: prepared ${item.id} for pred-test`,
      autonomyLevel: "AUTO",
      payload: { predictionId: "pred-test", realm: "business", outboxId: item.id, preparedAt: NOW },
    }, NOW);

    const result = await runPanelAction(makePanelArgs(d, "feedback", { up: true, outboxId: item.id }));
    expect(result.ok).toBe(true);

    const ledger = readLedger(d);
    // Surfaced event recorded
    const surfaced = ledger.find((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toBeDefined();
    expect(surfaced!.payload?.welcome).toBe(true);
    // Panel-action ledger entry
    const action = ledger.find((e) => e.type === "panel-action" && e.detail === "feedback:up");
    expect(action).toBeDefined();
  });

  it("up:false without why records ignored outcome + surfaced welcome:false + ok:true", async () => {
    const result = await runPanelAction(makePanelArgs(d, "feedback", { up: false }));
    expect(result.ok).toBe(true);

    const ledger = readLedger(d);
    const surfaced = ledger.find((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toBeDefined();
    expect(surfaced!.payload?.welcome).toBe(false);
    const action = ledger.find((e) => e.type === "panel-action" && e.detail === "feedback:down");
    expect(action).toBeDefined();
  });

  it("up:false with why calls learnFromFeedback path (no crash) + surfaced welcome:false", async () => {
    // FakeAdapter returns empty ops array — ensures no model entries are created
    const result = await runPanelAction(makePanelArgs(d, "feedback", { up: false, why: "too verbose" }));
    expect(result.ok).toBe(true);

    const ledger = readLedger(d);
    const surfaced = ledger.find((e) => e.type === ANTICIPATION_SURFACED);
    expect(surfaced).toBeDefined();
    expect(surfaced!.payload?.welcome).toBe(false);
  });

  it("up:true without outboxId routes to recordManualOutcome (verdict accepted, ready true, predictionId null)", async () => {
    // No outboxId provided — must NOT call recordApprovalOutcome; must call recordManualOutcome
    const result = await runPanelAction(makePanelArgs(d, "feedback", { up: true }));
    expect(result.ok).toBe(true);

    const ledger = readLedger(d);
    const outcomes = ledger.filter((e) => e.type === ANTICIPATION_OUTCOME);
    // Exactly one outcome recorded
    expect(outcomes).toHaveLength(1);
    const o = outcomes[0];
    expect(o.payload?.ready).toBe(true);
    expect(o.payload?.verdict).toBe("accepted");
    // Manual outcome — no prediction to link, so predictionId is null
    expect(o.payload?.predictionId).toBeNull();
  });

  it("exactly-one-outcome: feedback with up:true + outboxId + why writes ONE anticipation-outcome and ONE learned standard entry", async () => {
    // Seed an outbox item and a prepared event
    const item = draftToOutbox(d, "business", { kind: "note", title: "Draft to approve", body: "body" }, NOW);
    appendLedger(d, {
      type: ANTICIPATION_PREPARED,
      detail: `business: prepared ${item.id} for pred-exact`,
      autonomyLevel: "AUTO",
      payload: { predictionId: "pred-exact", realm: "business", outboxId: item.id, preparedAt: NOW },
    }, NOW);

    // FakeAdapter returns one valid add op
    const addOp = { op: "add", section: "standard", text: "warmer tone", confidence: 0.6 };
    const panelArgs = {
      dataRoot: d,
      realm: "business" as const,
      repoRoot: d,
      baselinePath: defaultBaselinePath(),
      name: "feedback",
      args: { up: true, outboxId: item.id, why: "too formal" },
      now: NOW,
      llm: new FakeAdapter(JSON.stringify([addOp])),
      auditorLlm: new FakeAdapter('{"verdict":"PASS"}'),
    };

    const result = await runPanelAction(panelArgs);
    expect(result.ok).toBe(true);

    const ledger = readLedger(d);
    const outcomes = ledger.filter((e) => e.type === ANTICIPATION_OUTCOME);
    // EXACTLY ONE outcome — not two (the double-record bug)
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].payload?.ready).toBe(true);

    // And one learned standard entry in the user model
    const model = readUserModel(d, "business");
    const standard = model.entries.filter((e) => e.section === "standard");
    expect(standard).toHaveLength(1);
    expect(standard[0].text).toBe("warmer tone");
  });

  it("control-plane propagation: feedback with why + killswitch-throwing llm rejects and writes no events", async () => {
    class KillswitchLlm implements LLMPort {
      async complete(_req: CompleteRequest): Promise<CompleteResult> {
        throw new KillswitchEngagedError("test killswitch");
      }
    }

    const panelArgs = {
      dataRoot: d,
      realm: "business" as const,
      repoRoot: d,
      baselinePath: defaultBaselinePath(),
      name: "feedback",
      args: { up: true, why: "too formal" },
      now: NOW,
      llm: new KillswitchLlm(),
      auditorLlm: new FakeAdapter('{"verdict":"PASS"}'),
    };

    // Must reject (throw), not resolve to { ok: false }
    await expect(runPanelAction(panelArgs)).rejects.toBeInstanceOf(KillswitchEngagedError);

    // No half-recorded state — no outcome, no surfaced, no panel-action event written
    const ledger = readLedger(d);
    const outcomes = ledger.filter((e) => e.type === ANTICIPATION_OUTCOME);
    const surfaced = ledger.filter((e) => e.type === ANTICIPATION_SURFACED);
    const panelActions = ledger.filter((e) => e.type === "panel-action" && e.detail?.startsWith("feedback:"));
    expect(outcomes).toHaveLength(0);
    expect(surfaced).toHaveLength(0);
    expect(panelActions).toHaveLength(0);
  });
});

// ── KNOWN_ACTIONS ─────────────────────────────────────────────────────────────

describe("KNOWN_ACTIONS", () => {
  it("contains 'feedback'", () => {
    expect(KNOWN_ACTIONS.has("feedback")).toBe(true);
  });

  it("unknown action returns ok:false", async () => {
    const d = makeScratch();
    try {
      const result = await runPanelAction(makePanelArgs(d, "no-such-action", {}));
      expect(result.ok).toBe(false);
      expect(result.detail).toContain("no-such-action");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
