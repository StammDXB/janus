import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { gatherPanelData } from "../src/kernel/panel/data.js";
import { engagePause } from "../src/kernel/control/killswitch.js";
import { appendLedger } from "../src/kernel/control/ledger.js";

describe("gatherPanelData", () => {
  it("reads killswitch, budget, coverage, proposals, ledger from files", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-paneldata-"));
    try {
      initData(d);
      const now = "2026-06-23T12:00:00Z";
      engagePause(d, "drill", now);
      const data = await gatherPanelData(d, now);
      expect(data.killswitch.paused).toBe(true);
      expect(data.killswitch.reason).toContain("drill");
      expect(data.budget.day).toBe("2026-06-23");
      expect(data.budget.callCap).toBeGreaterThan(0);
      expect(data.coverage.caseCount).toBeGreaterThan(0);
      expect(typeof data.coverage.pass).toBe("boolean");
      expect(Array.isArray(data.proposals)).toBe(true);
      // the pause we engaged is the most recent ledger entry
      expect(data.ledger[data.ledger.length - 1].type).toBe("pause");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("returns at most 50 ledger entries even when ledger has more", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-paneldata-bound-"));
    try {
      initData(d);
      const now = "2026-06-23T12:00:00Z";
      // Write 55 ledger entries
      for (let i = 0; i < 55; i++) {
        appendLedger(d, { type: "test-event", detail: `entry-${i}` }, now);
      }
      const data = await gatherPanelData(d, now);
      expect(data.ledger.length).toBeLessThanOrEqual(50);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
