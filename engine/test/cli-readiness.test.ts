import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { recordOutcome } from "../src/kernel/anticipation/events.js";
import { computeMetrics } from "../src/kernel/anticipation/metrics.js";
import { formatReadinessReport } from "../src/kernel/anticipation/format.js";

const NOW = "2026-06-22T10:00:00Z";
const minus = (iso: string, days: number) => new Date(Date.parse(iso) - days * 86_400_000).toISOString();
let roots: string[] = [];
function freshRoot(): string { const d = mkdtempSync(join(tmpdir(), "janus-rdy-")); roots.push(d); return d; }
afterEach(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); roots = []; });

describe("formatReadinessReport", () => {
  it("renders the rolling readiness rate and a window-over-window trend", () => {
    const root = freshRoot();
    // previous window (8 days ago): 0/1 ready; current window: 1/1 ready → climbing
    recordOutcome(root, { realm: "business", ready: false, verdict: "none" }, minus(NOW, 8));
    recordOutcome(root, { realm: "business", ready: true, verdict: "accepted", leadMs: 3_600_000 }, NOW);
    const windowDays = 7;
    const cur = computeMetrics(root, NOW, { windowDays });
    const prev = computeMetrics(root, minus(NOW, windowDays), { windowDays });
    const report = formatReadinessReport(cur, prev);
    expect(report).toMatch(/readiness/i);
    expect(report).toMatch(/100%/);   // current readiness
    expect(report).toMatch(/7-day/);  // window label
  });

  it("handles the no-data case without throwing", () => {
    const root = freshRoot();
    const cur = computeMetrics(root, NOW);
    const prev = computeMetrics(root, minus(NOW, 7));
    expect(() => formatReadinessReport(cur, prev)).not.toThrow();
    expect(formatReadinessReport(cur, prev)).toMatch(/no data|n\/a/i);
  });
});
