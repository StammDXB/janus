import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import {
  recordSurfaced, recordOutcome, recordWorkOpen, recordWorkAdvanced,
} from "../src/kernel/anticipation/events.js";
import { computeMetrics, LEAD_TARGET_MS } from "../src/kernel/anticipation/metrics.js";

const NOW = "2026-06-22T10:00:00Z";
const minus = (iso: string, days: number) => new Date(Date.parse(iso) - days * 86_400_000).toISOString();

let roots: string[] = [];
function freshRoot(): string { const d = mkdtempSync(join(tmpdir(), "janus-antm-")); roots.push(d); return d; }
afterEach(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); roots = []; });

describe("computeMetrics", () => {
  it("returns all-null on an empty ledger", () => {
    const m = computeMetrics(freshRoot(), NOW);
    expect(m.readiness).toBeNull();
    expect(m.acceptance).toBeNull();
    expect(m.leadScore).toBeNull();
    expect(m.continuity).toBeNull();
    expect(m.silence).toBeNull();
  });

  it("computes readiness + acceptance from outcomes", () => {
    const root = freshRoot();
    recordOutcome(root, { realm: "business", ready: true, verdict: "accepted", leadMs: LEAD_TARGET_MS }, NOW);
    recordOutcome(root, { realm: "business", ready: true, verdict: "edited", leadMs: LEAD_TARGET_MS / 2 }, NOW);
    recordOutcome(root, { realm: "business", ready: false, verdict: "none" }, NOW);
    const m = computeMetrics(root, NOW);
    expect(m.readiness).toBeCloseTo(2 / 3);            // 2 ready of 3 needs
    expect(m.acceptance).toBeCloseTo(1 / 2);           // 1 accepted of 2 judged (none verdict excluded)
    expect(m.leadTimeMs).toBe((LEAD_TARGET_MS + LEAD_TARGET_MS / 2) / 2); // median of two
    expect(m.leadScore).toBeCloseTo(0.75);             // (mid of 1.0 and 0.5)
    expect(m.counts).toMatchObject({ needs: 3, ready: 2, judged: 2, accepted: 1 });
  });

  it("computes silence discipline from surfaced events", () => {
    const root = freshRoot();
    recordSurfaced(root, { realm: "business", welcome: true }, NOW);
    recordSurfaced(root, { realm: "business", welcome: true }, NOW);
    recordSurfaced(root, { realm: "business", welcome: false }, NOW);
    expect(computeMetrics(root, NOW).silence).toBeCloseTo(2 / 3);
  });

  it("computes continuity from open/advanced work (distinct ids, advanced must be open)", () => {
    const root = freshRoot();
    recordWorkOpen(root, { workItemId: "w1", realm: "business" }, NOW);
    recordWorkOpen(root, { workItemId: "w2", realm: "business" }, NOW);
    recordWorkAdvanced(root, { workItemId: "w1", realm: "business" }, NOW);
    recordWorkAdvanced(root, { workItemId: "w3", realm: "business" }, NOW); // not open → ignored
    expect(computeMetrics(root, NOW).continuity).toBeCloseTo(1 / 2);
  });

  it("excludes events older than the rolling window", () => {
    const root = freshRoot();
    recordOutcome(root, { realm: "business", ready: true, verdict: "accepted" }, minus(NOW, 8)); // outside 7d
    recordOutcome(root, { realm: "business", ready: false, verdict: "none" }, NOW);               // inside
    const m = computeMetrics(root, NOW, { windowDays: 7 });
    expect(m.counts.needs).toBe(1);
    expect(m.readiness).toBe(0); // 0 ready of 1 need in-window
  });
});
