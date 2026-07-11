import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBaseline, saveBaseline, rebaseBaseline } from "../src/kernel/eval/baseline.js";
import type { EvalResult } from "../src/kernel/eval/types.js";

const res = (id: string, score: number): EvalResult => ({
  id, dimension: "recall", tier: "deterministic", score, pass: true, detail: "",
});

describe("baseline ratchet", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-ratchet-")); });

  it("saveBaseline max-merges — a lower re-recorded score never lowers the floor", () => {
    const path = join(dir, "baseline.json");
    saveBaseline(path, [res("a", 0.9)]);
    saveBaseline(path, [res("a", 0.7)]);
    expect(loadBaseline(path).a).toBe(0.9); // floor holds
  });

  it("rebaseBaseline is the sole owner-only lowering path", () => {
    const path = join(dir, "baseline.json");
    saveBaseline(path, [res("a", 0.9)]);
    const out = rebaseBaseline(path, "a", 0.6, {
      operator: "lucas",
      reason: "case rubric changed",
      now: "2026-07-11T00:00:00Z",
    });
    expect(out).toEqual({ previous: 0.9, next: 0.6 });
    expect(loadBaseline(path).a).toBe(0.6);
  });

  it("rebase with an empty reason throws", () => {
    const path = join(dir, "baseline.json");
    saveBaseline(path, [res("a", 0.9)]);
    expect(() =>
      rebaseBaseline(path, "a", 0.5, { operator: "lucas", reason: "", now: "2026-07-11T00:00:00Z" })
    ).toThrow();
  });
});
