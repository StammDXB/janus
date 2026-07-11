// engine/test/panel-dial.test.ts
// FIX 2: the panel must render the autonomy dial (control/dial.json) as a live source.
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeDial } from "../src/kernel/onboarding/dial.js";
import { gatherPanelData, type PanelData } from "../src/kernel/panel/data.js";
import { renderLivePanel } from "../src/kernel/panel/render-live.js";
import { DEFAULT_LAYOUT } from "../src/kernel/panel/layout.js";

const NOW = "2026-06-26T12:00:00Z";

describe("panel dial card (dial.json as a live source)", () => {
  it("gatherPanelData surfaces dial.json capabilities", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-dial-"));
    try {
      initData(d);
      writeDial(d, NOW);
      const data = await gatherPanelData(d, NOW);
      expect(Array.isArray(data.dial)).toBe(true);
      expect(data.dial!.some((e) => e.capability === "external-send" && e.level === "A0")).toBe(true);
      expect(data.dial!.some((e) => e.capability === "constitution-amend" && e.level === "A0")).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("gatherPanelData tolerates a missing dial.json (empty array, no throw)", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-dial-missing-"));
    try {
      initData(d); // intentionally no writeDial
      const data = await gatherPanelData(d, NOW);
      expect(Array.isArray(data.dial)).toBe(true);
      expect(data.dial!.length).toBe(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("renderLivePanel includes the dial card rendering when dial data is present", () => {
    const data: PanelData = {
      killswitch: { paused: false, reason: "" },
      budget: { day: NOW.slice(0, 10), calls: 0, callCap: 300, tokens: 0, tokenCap: 5_000_000, costUSD: 0 },
      coverage: { coverageRatio: 1, passRate: 1, pass: true, caseCount: 14 },
      proposals: [],
      ledger: [],
      dial: [{ capability: "external-send", level: "A0" }],
    };
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "tok123token123token123token12345");
    expect(html).toContain("Autonomy dial");
  });
});
