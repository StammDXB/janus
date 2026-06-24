import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPanelEvalCase, PANEL_EVAL_CASE_ID, PANEL_CAPABILITY } from "../src/kernel/panel/eval-case.js";
import { DEFAULT_LAYOUT, layoutPath } from "../src/kernel/panel/layout.js";

const ctx = { llm: null as never, judge: null as never, now: "2026-06-23T00:00:00Z" };

function seed(d: string, layout: unknown): void {
  mkdirSync(join(d, "control"), { recursive: true });
  writeFileSync(layoutPath(d), JSON.stringify(layout));
}

describe("loadPanelEvalCase", () => {
  it("passes for a valid layout", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-pec-"));
    try {
      seed(d, DEFAULT_LAYOUT);
      const c = loadPanelEvalCase(d);
      expect(c.id).toBe(PANEL_EVAL_CASE_ID);
      expect(c.capability).toBe(PANEL_CAPABILITY);
      expect((await c.run(ctx)).pass).toBe(true);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it("fails for an out-of-catalog component", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-pec-"));
    try {
      seed(d, { version: 1, title: "X", panels: [{ type: "raw-iframe" }] });
      expect((await loadPanelEvalCase(d).run(ctx)).pass).toBe(false);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
  it("fails (does not throw) for a missing/garbage layout file", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-pec-"));
    try {
      const out = await loadPanelEvalCase(d).run(ctx); // no file
      expect(out.pass).toBe(false);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
