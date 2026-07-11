import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  parseLayout, validateLayout, DEFAULT_LAYOUT, seedPanelLayout, layoutPath, LAYOUT_VERSION,
} from "../src/kernel/panel/layout.js";

describe("panel layout", () => {
  it("the default layout validates against the catalog", () => {
    expect(validateLayout(DEFAULT_LAYOUT)).toEqual({ ok: true, errors: [] });
  });
  it("rejects an out-of-catalog component (fail-closed)", () => {
    const bad = { version: LAYOUT_VERSION, title: "X", panels: [{ type: "raw-iframe" }] };
    const v = validateLayout(bad as never);
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/unknown component "raw-iframe"/);
  });
  it("rejects an unknown prop on a known component", () => {
    const bad = { version: LAYOUT_VERSION, title: "X", panels: [{ type: "ledger-tail", src: "http://evil" }] };
    const v = validateLayout(bad as never);
    expect(v.ok).toBe(false);
    expect(v.errors.join(" ")).toMatch(/unknown prop "src"/);
  });
  it("rejects a wrong-typed prop", () => {
    const bad = { version: LAYOUT_VERSION, title: "X", panels: [{ type: "ledger-tail", limit: "ten" }] };
    expect(validateLayout(bad as never).ok).toBe(false);
  });
  it("rejects an unknown layout version", () => {
    const bad = { version: 99, title: "X", panels: [] };
    expect(validateLayout(bad as never).ok).toBe(false);
  });
  it("parseLayout throws on a non-object / missing panels", () => {
    expect(() => parseLayout("[]")).toThrow();
    expect(() => parseLayout('{"version":1,"title":"x"}')).toThrow();
  });
  it("parseLayout throws when a panel node is not an object", () => {
    expect(() => parseLayout('{"version":1,"title":"x","panels":[null]}')).toThrow();
    expect(() => parseLayout('{"version":1,"title":"x","panels":[42]}')).toThrow();
    expect(() => parseLayout('{"version":1,"title":"x","panels":[{"title":"no type field"}]}')).toThrow();
  });
  it("seedPanelLayout writes the default once, then is idempotent", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-layout-"));
    try {
      expect(seedPanelLayout(d)).toBe(true);
      expect(existsSync(layoutPath(d))).toBe(true);
      expect(seedPanelLayout(d)).toBe(false);
      expect(validateLayout(parseLayout(readFileSync(layoutPath(d), "utf8")))).toEqual({ ok: true, errors: [] });
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  // Regression: the committed source-of-truth layout file shadows DEFAULT_LAYOUT at
  // render time (server-core loadLayout). If it ships a stale subset of the card
  // catalog, a plain deploy silently drops whatever cards the code default added —
  // exactly the panel-regression this guards against. The committed file must carry
  // every card type present in DEFAULT_LAYOUT and validate against the catalog.
  describe("committed panel.layout.json (source of truth)", () => {
    const committedPath = join(__dirname, "..", "..", "data", "control", "panel.layout.json");

    it("parses and validates against the fixed catalog", () => {
      expect(existsSync(committedPath)).toBe(true);
      const layout = parseLayout(readFileSync(committedPath, "utf8"));
      expect(validateLayout(layout)).toEqual({ ok: true, errors: [] });
    });

    it("carries every card type that DEFAULT_LAYOUT ships (no silent card drop on deploy)", () => {
      const committed = parseLayout(readFileSync(committedPath, "utf8"));
      const committedTypes = new Set(committed.panels.map((p) => p.type));
      const missing = DEFAULT_LAYOUT.panels
        .map((p) => p.type)
        .filter((t) => !committedTypes.has(t));
      expect(missing).toEqual([]);
    });
  });
});
