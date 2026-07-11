import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBaseline, saveBaseline, defaultBaselinePath } from "../src/kernel/eval/baseline.js";
import type { EvalResult } from "../src/kernel/eval/types.js";

const res = (id: string, score: number): EvalResult => ({
  id, dimension: "recall", tier: "deterministic", score, pass: true, detail: "",
});

describe("baseline I/O", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-bl-")); });

  it("returns {} when the baseline file is absent", () => {
    expect(loadBaseline(join(dir, "nope.json"))).toEqual({});
  });

  it("round-trips results to a {id: score} map", () => {
    const path = join(dir, "sub", "baseline.json");
    saveBaseline(path, [res("b", 0.9), res("a", 1)]);
    expect(loadBaseline(path)).toEqual({ a: 1, b: 0.9 });
  });

  it("defaultBaselinePath points at engine/eval/baseline.json", () => {
    expect(defaultBaselinePath().replace(/\\/g, "/")).toMatch(/engine\/eval\/baseline\.json$/);
  });

  it("merges over an existing baseline instead of replacing (never silently drops ids)", () => {
    const path = join(dir, "baseline.json");
    saveBaseline(path, [res("a", 1), res("live", 1)]);
    saveBaseline(path, [res("a", 0.9)]); // re-record only 'a' (e.g. deterministic-only --update-baseline)
    // ratchet: floors only rise — a lower re-recorded score never lowers the recorded floor
    expect(loadBaseline(path)).toEqual({ a: 1, live: 1 });
  });
});
