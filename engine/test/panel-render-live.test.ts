import { describe, it, expect } from "vitest";
import { renderLivePanel } from "../src/kernel/panel/render-live.js";
import { DEFAULT_LAYOUT } from "../src/kernel/panel/layout.js";
import type { PanelData } from "../src/kernel/panel/data.js";

const data: PanelData = {
  killswitch: { paused: false, reason: "" },
  budget: { day: "2026-06-23", calls: 3, callCap: 300, tokens: 1200, tokenCap: 5000000, costUSD: 0.0456 },
  coverage: { coverageRatio: 1, passRate: 1, pass: true, caseCount: 14 },
  proposals: [{ id: "panel-layout", intent: "update control panel layout", disposition: "auto-merge-eligible" }],
  ledger: [
    { seq: 1, ts: "2026-06-23T00:00:00Z", type: "model-call", detail: "claude (~10 tokens)", prevHash: "0", hash: "a" } as never,
  ],
};

describe("renderLivePanel", () => {
  it("1: output contains 'Killswitch' (cockpit card heading)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("Killswitch");
  });

  it("2: output contains id=\"chatinput\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain('id="chatinput"');
  });

  it("3: output contains data-action=\"pause\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain('data-action="pause"');
  });

  it("4: output contains data-action=\"reflect\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain('data-action="reflect"');
  });

  it("5: output contains fetch( and /api/state (polling script)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("fetch(");
    expect(html).toContain("/api/state");
  });

  it("6: output contains the token string 'abc123testtoken' when passed as token arg", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("abc123testtoken");
  });

  it("7: XSS — proposal with script in intent must not contain raw script tag from data", () => {
    const evil: PanelData = {
      ...data,
      proposals: [{ id: "xss-test", intent: "<script>alert(1)</script>", disposition: "pending" }],
    };
    const html = renderLivePanel(DEFAULT_LAYOUT, evil, "abc123testtoken");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("8: output contains id=\"chatlog\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain('id="chatlog"');
  });

  it("9: output starts with <!doctype (standalone HTML doc)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html.toLowerCase()).toMatch(/^<!doctype/);
  });

  it("10: script targets getElementById('cockpit') — live refresh updates the correct container", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain('getElementById("cockpit")');
  });

  it("11: script polls /api/state endpoint", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("/api/state");
  });

  it("12: script does NOT reference getElementById('ks-state') — dead id eliminated", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).not.toContain('getElementById("ks-state")');
  });

  it("13: chat pane has a 'Chat with Janus' header", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("Chat with Janus");
  });

  it("14: chat pane has the welcome/empty-state message", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("Ask me anything");
    expect(html).toContain("skills, reminders, calendar");
  });

  // Extract the single inline <script> body the browser would execute.
  function scriptBody(html: string): string {
    const m = html.match(/<script>([\s\S]*?)<\/script>/);
    if (!m) throw new Error("no inline <script> found in panel HTML");
    return m[1]!;
  }

  it("15: inline script parses as valid JavaScript (no broken string literals)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    // new Function compiles (parses) the body without executing it. A broken
    // string literal — e.g. an unescaped apostrophe inside a single-quoted
    // string — throws SyntaxError here, exactly as the browser would.
    expect(() => new Function(scriptBody(html))).not.toThrow();
  });

  it("16: Enter key in the chat input sends the message (keydown handler on chatinput)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    const body = scriptBody(html);
    expect(body).toContain('getElementById("chatinput")');
    expect(body).toMatch(/addEventListener\(\s*["']keydown["']/);
    expect(body).toContain('"Enter"');
  });

  // The rendered cockpit markup, excluding the inline <script> (whose template
  // always contains the approve-button string regardless of data).
  function bodyMarkup(html: string): string {
    return html.split("<script>")[0]!;
  }

  it("17: an auto-merge-eligible proposal renders an Approve button", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    const markup = bodyMarkup(html);
    expect(markup).toContain('data-action="approve-proposal"');
    expect(markup).toContain('data-id="panel-layout"');
  });

  it("18: a non-eligible proposal renders NO Approve button (no dead no-op)", () => {
    const pending: PanelData = {
      ...data,
      proposals: [{ id: "needs-rev", intent: "x", disposition: "needs-review" }],
    };
    const markup = bodyMarkup(renderLivePanel(DEFAULT_LAYOUT, pending, "abc123testtoken"));
    expect(markup).not.toContain('data-action="approve-proposal"');
    expect(markup).toContain("awaiting review");
  });

  it("19: panel surfaces action outcomes (toast element + result handling in script)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain('id="toast"');
    const body = scriptBody(html);
    expect(body).toContain("showToast");
    expect(body).toMatch(/r\.ok === false/);
  });

  it("20: chat bubbles use white-space:pre-wrap so plain-text newlines render", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("white-space:pre-wrap");
  });

  it("21: budget card shows the real spend figure", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data, "abc123testtoken");
    expect(html).toContain("$0.0456");
    expect(html).toContain("(real)");
  });
});
