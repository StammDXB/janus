import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { recordOutcome } from "../src/kernel/anticipation/events.js";
import { computeMetrics } from "../src/kernel/anticipation/metrics.js";

const NOW = "2026-06-22T10:00:00Z";
const minus = (iso: string, days: number) => new Date(Date.parse(iso) - days * 86_400_000).toISOString();

let roots: string[] = [];
function freshRoot(): string { const d = mkdtempSync(join(tmpdir(), "janus-antwb-")); roots.push(d); return d; }
afterEach(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); roots = []; });

describe("computeMetrics window is bounded above by `now`", () => {
  it("excludes events that occur AFTER the window-end `now`", () => {
    const root = freshRoot();
    recordOutcome(root, { realm: "business", ready: true, verdict: "accepted" }, NOW);
    // Evaluate as of 8 days BEFORE the event: the event is in the future relative
    // to this `now`, so it must NOT be counted.
    const m = computeMetrics(root, minus(NOW, 8), { windowDays: 7 });
    expect(m.counts.needs).toBe(0);
    expect(m.readiness).toBeNull();
  });

  it("yields a prior window disjoint from the current one (the trend depends on this)", () => {
    const root = freshRoot();
    recordOutcome(root, { realm: "business", ready: true, verdict: "accepted" }, NOW);
    const windowDays = 7;
    const current = computeMetrics(root, NOW, { windowDays });            // [NOW-7d, NOW]
    const previous = computeMetrics(root, minus(NOW, windowDays), { windowDays }); // [NOW-14d, NOW-7d]
    expect(current.counts.needs).toBe(1);
    expect(current.readiness).toBe(1);
    expect(previous.counts.needs).toBe(0);  // the NOW event is after the prior window's end
    expect(previous.readiness).toBeNull();  // → trend has a real null prior, not a leaked duplicate
  });
});
