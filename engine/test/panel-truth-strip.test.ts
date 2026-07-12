// engine/test/panel-truth-strip.test.ts — TDD: renderTruthStrip (D1/T5)
import { describe, it, expect } from "vitest";
import { renderTruthStrip } from "../src/kernel/panel/render-live.js";
import type { PanelData } from "../src/kernel/panel/data.js";

const data: PanelData = {
  killswitch: { paused: false, reason: "" },
  budget: { day: "2026-06-23", calls: 3, callCap: 300, tokens: 1200, tokenCap: 5000000, costUSD: 0.0456 },
  coverage: { coverageRatio: 1, passRate: 1, pass: true, caseCount: 14 },
  proposals: [],
  ledger: [],
  anticipation: { readiness: null, items: [] },
};

describe("renderTruthStrip", () => {
  it("shows real budget cost", () => {
    expect(renderTruthStrip(data)).toContain("$0.0456");
  });

  it("shows ACTIVE when not paused", () => {
    expect(renderTruthStrip(data)).toContain("ACTIVE");
  });

  it("renders the reason in the strip when PAUSED", () => {
    const paused: PanelData = { ...data, killswitch: { paused: true, reason: "manual pause" } };
    const html = renderTruthStrip(paused);
    expect(html).toContain("PAUSED");
    expect(html).toContain("manual pause");
  });

  it("includes a resume button with confirm when PAUSED", () => {
    const paused: PanelData = { ...data, killswitch: { paused: true, reason: "op" } };
    const html = renderTruthStrip(paused);
    expect(html).toContain('data-action="resume"');
    expect(html).toContain("data-confirm");
  });

  it("shows the waiting-for-you count of tray items (T7)", () => {
    const withItems: PanelData = {
      ...data,
      anticipation: {
        readiness: null,
        items: [
          { kind: "tray", id: "a", title: "Memo", outboxId: "a" },
          { kind: "tray", id: "b", title: "Plan", outboxId: "b" },
          { kind: "prediction", id: "p", title: "x", confidence: 0.9 },
        ],
      },
    };
    expect(renderTruthStrip(withItems)).toContain("2 waiting for you");
  });

  it("omits the waiting-for-you span when there are no tray items (silence discipline)", () => {
    const empty: PanelData = { ...data, anticipation: { readiness: null, items: [] } };
    expect(renderTruthStrip(empty)).not.toContain("waiting for you");
  });
});
