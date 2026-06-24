import { describe, it, expect } from "vitest";
import { renderPanel, escapeHtml } from "../src/kernel/panel/render.js";
import { DEFAULT_LAYOUT } from "../src/kernel/panel/layout.js";
import type { PanelData } from "../src/kernel/panel/data.js";

const data: PanelData = {
  killswitch: { paused: false, reason: "" },
  budget: { day: "2026-06-23", calls: 3, callCap: 300, tokens: 1200, tokenCap: 5000000 },
  coverage: { coverageRatio: 1, passRate: 1, pass: true, caseCount: 14 },
  proposals: [{ id: "panel-layout", intent: "update control panel layout", disposition: "auto-merge-eligible" }],
  ledger: [
    { seq: 1, ts: "2026-06-23T00:00:00Z", type: "model-call", detail: "claude (~10 tokens)", prevHash: "0", hash: "a" } as never,
  ],
};

describe("renderPanel", () => {
  it("produces a standalone HTML doc titled by the layout", () => {
    const html = renderPanel(DEFAULT_LAYOUT, data);
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("Janus Control Panel");
  });
  it("renders each catalog component's data", () => {
    const html = renderPanel(DEFAULT_LAYOUT, data);
    expect(html).toMatch(/3\s*\/\s*300/);            // budget calls
    expect(html).toMatch(/100%/);                    // coverage
    expect(html).toContain("panel-layout");          // proposal inbox
    expect(html).toContain("model-call");            // ledger tail
    expect(html).toMatch(/active/i);                 // killswitch (not paused)
  });
  it("escapes dynamic text (no raw HTML injection from ledger detail)", () => {
    const evil: PanelData = { ...data, ledger: [{ seq: 1, ts: "t", type: "x", detail: "<script>alert(1)</script>", prevHash: "0", hash: "a" } as never] };
    const html = renderPanel({ version: 1, title: "T", panels: [{ type: "ledger-tail", limit: 5 }] }, evil);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
