import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { recordOutcome, recordSurfaced } from "../src/kernel/anticipation/events.js";
import { buildAnticipationResults } from "../src/kernel/anticipation/eval-results.js";

const NOW = "2026-06-22T10:00:00Z";
let roots: string[] = [];
function freshRoot(): string { const d = mkdtempSync(join(tmpdir(), "janus-anter-")); roots.push(d); return d; }
afterEach(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); roots = []; });

describe("buildAnticipationResults", () => {
  it("emits nothing when there is no data (preserves baseline via merge)", () => {
    expect(buildAnticipationResults(freshRoot(), NOW)).toEqual([]);
  });

  it("emits one result per non-null metric, dimension=anticipation", () => {
    const root = freshRoot();
    recordOutcome(root, { realm: "business", ready: true, verdict: "accepted", leadMs: 3_600_000 }, NOW);
    recordOutcome(root, { realm: "business", ready: false, verdict: "none" }, NOW);
    recordSurfaced(root, { realm: "business", welcome: true }, NOW);
    const results = buildAnticipationResults(root, NOW);
    const ids = results.map((r) => r.id).sort();
    expect(ids).toContain("anticipation:readiness");
    expect(ids).toContain("anticipation:acceptance");
    expect(ids).toContain("anticipation:lead-time");
    expect(ids).toContain("anticipation:silence");
    expect(ids).not.toContain("anticipation:continuity"); // no work events → null → omitted
    for (const r of results) {
      expect(r.dimension).toBe("anticipation");
      expect(r.tier).toBe("deterministic");
      expect(r.pass).toBe(true);
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(1);
    }
    const readiness = results.find((r) => r.id === "anticipation:readiness")!;
    expect(readiness.score).toBeCloseTo(0.5); // 1 ready of 2 needs
  });
});
