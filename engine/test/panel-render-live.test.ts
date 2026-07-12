import { describe, it, expect } from "vitest";
import { renderLivePanel } from "../src/kernel/panel/render-live.js";
import { DEFAULT_LAYOUT, type PanelLayout } from "../src/kernel/panel/layout.js";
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
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("Killswitch");
  });

  it("2: output contains id=\"chatinput\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('id="chatinput"');
  });

  it("3: output contains data-action=\"pause\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('data-action="pause"');
  });

  it("4: output contains data-action=\"reflect\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('data-action="reflect"');
  });

  it("5: output contains fetch( and /api/cockpit (single-renderer polling script)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("fetch(");
    expect(html).toContain("/api/cockpit");
  });

  it("6: page HTML must NOT contain a token or a const TOKEN inline", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).not.toContain("abc123testtoken");
    expect(html).not.toContain("const TOKEN");
  });

  it("7: XSS — proposal with script in intent must not contain raw script tag from data", () => {
    const evil: PanelData = {
      ...data,
      proposals: [{ id: "xss-test", intent: "<script>alert(1)</script>", disposition: "pending" }],
    };
    const html = renderLivePanel(DEFAULT_LAYOUT, evil);
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("8: output contains id=\"chatlog\"", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('id="chatlog"');
  });

  it("9: output starts with <!doctype (standalone HTML doc)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html.toLowerCase()).toMatch(/^<!doctype/);
  });

  it("10: script targets getElementById('cockpit') — live refresh updates the correct container", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('getElementById("cockpit")');
  });

  it("11: script polls /api/cockpit endpoint (the server-rendered, layout-governed html)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("/api/cockpit");
  });

  it("12: script does NOT reference getElementById('ks-state') — dead id eliminated", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).not.toContain('getElementById("ks-state")');
  });

  it("13: chat pane has a 'Chat with Janus' header", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("Chat with Janus");
  });

  it("14: chat pane has the welcome/empty-state message", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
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
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    // new Function compiles (parses) the body without executing it. A broken
    // string literal — e.g. an unescaped apostrophe inside a single-quoted
    // string — throws SyntaxError here, exactly as the browser would.
    expect(() => new Function(scriptBody(html))).not.toThrow();
  });

  it("16: Enter key in the chat input sends the message (keydown handler on chatinput)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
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
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    const markup = bodyMarkup(html);
    expect(markup).toContain('data-action="approve-proposal"');
    expect(markup).toContain('data-id="panel-layout"');
  });

  it("18: a non-eligible proposal renders NO Approve button (no dead no-op)", () => {
    const pending: PanelData = {
      ...data,
      proposals: [{ id: "needs-rev", intent: "x", disposition: "needs-review" }],
    };
    const markup = bodyMarkup(renderLivePanel(DEFAULT_LAYOUT, pending));
    expect(markup).not.toContain('data-action="approve-proposal"');
    expect(markup).toContain("awaiting review");
  });

  it("19: panel surfaces action outcomes (toast element + result handling in script)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('id="toast"');
    const body = scriptBody(html);
    expect(body).toContain("showToast");
    expect(body).toMatch(/r\.ok === false/);
  });

  it("20: chat bubbles use white-space:pre-wrap so plain-text newlines render", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("white-space:pre-wrap");
  });

  it("21: budget card shows the real spend figure", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("$0.0456");
    expect(html).toContain("(real)");
  });

  it("22: client script no longer contains the duplicated hardcoded card builder (single renderer)", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).not.toContain("function buildCockpitHtml");
  });

  it("23: autonomy-dial node renders capability/level rows from d.dial", () => {
    const layout: PanelLayout = { version: 1, title: "T", panels: [{ type: "autonomy-dial", title: "Autonomy dial" }] };
    const withDial: PanelData = { ...data, dial: [{ capability: "external-send", level: "A0" }] };
    const html = renderLivePanel(layout, withDial);
    expect(html).toContain("Autonomy dial");
    expect(html).toContain("external-send");
    expect(html).toContain("A0");
  });

  it("24: autonomy-dial node renders without throwing (empty state) when d.dial is absent", () => {
    const layout: PanelLayout = { version: 1, title: "T", panels: [{ type: "autonomy-dial", title: "Autonomy dial" }] };
    let html = "";
    expect(() => { html = renderLivePanel(layout, data); }).not.toThrow();
    expect(html).toContain("Autonomy dial");
  });

  it("25: anticipation-flight-deck node renders readiness percentage and tray items", () => {
    const layout: PanelLayout = {
      version: 1,
      title: "T",
      panels: [{ type: "anticipation-flight-deck", title: "Flight Deck — what I'm anticipating" }],
    };
    const withAnticipation: PanelData = {
      ...data,
      anticipation: {
        readiness: 0.42,
        items: [{ kind: "tray", id: "i1", title: "Draft reply to Lucas", outboxId: "ob-1" }],
      },
    };
    const html = renderLivePanel(layout, withAnticipation);
    expect(html).toContain("Flight Deck");
    expect(html).toContain("42%");
    expect(html).toContain("Draft reply to Lucas");
    expect(html).toContain("tray");
  });

  it("26: anticipation-flight-deck node renders the empty state when there are no items and no readiness data", () => {
    const layout: PanelLayout = {
      version: 1,
      title: "T",
      panels: [{ type: "anticipation-flight-deck", title: "Flight Deck" }],
    };
    // `data` has no `anticipation` field at all (mirrors real callers that predate T7).
    const html = renderLivePanel(layout, data);
    expect(html).toContain("Flight Deck");
    expect(html).toContain("nothing anticipated yet");
  });

  it("27: killswitch card shows a Pause button with confirm when ACTIVE", () => {
    const active: PanelData = { ...data, killswitch: { paused: false, reason: "" } };
    const html = renderLivePanel(DEFAULT_LAYOUT, active);
    expect(html).toContain('data-action="pause"');
    expect(html).toContain("data-confirm");
  });

  it("28: killswitch card shows a Resume button with confirm when PAUSED", () => {
    const paused: PanelData = { ...data, killswitch: { paused: true, reason: "op" } };
    const html = renderLivePanel(DEFAULT_LAYOUT, paused);
    expect(html).toContain('data-action="resume"');
    expect(html).toContain("data-confirm");
  });

  // --- T5: conversation-first UI (D1/D2/D3/D5/D6) ---

  it("29: emits truth strip, conversation, cockpit in that DOM order", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    const a = html.indexOf('id="truth-strip"');
    const b = html.indexOf('id="conversation"');
    const c = html.indexOf('id="cockpit"');
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it("30: killswitch pill + pause button live inside the truth strip", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    const strip = html.slice(html.indexOf('id="truth-strip"'), html.indexOf('id="conversation"'));
    expect(strip).toContain('data-action="pause"');
  });

  it("31: script has EventSource live status and no silent '(no reply)' path", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("EventSource(");
    expect(html).toContain("/api/events");
    expect(html).not.toContain("(no reply)");
  });

  it("32: script renders {ok:false} as an error bubble", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("msg error");
  });

  it("33: assistant bubbles use server-rendered replyHtml", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("replyHtml");
  });

  it("34: responsive: 700px breakpoint + cockpit toggle present", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain("@media(max-width:700px)");
    expect(html).toContain('id="cockpit-toggle"');
  });

  it("35: status indicator element exists", () => {
    const html = renderLivePanel(DEFAULT_LAYOUT, data);
    expect(html).toContain('id="status-line"');
  });
});
