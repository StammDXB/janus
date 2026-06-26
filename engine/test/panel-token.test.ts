// engine/test/panel-token.test.ts
// TDD: stable, persisted panel token so the supervised panel URL survives restarts.
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { resolvePanelToken } from "../src/kernel/panel/token.js";

describe("resolvePanelToken", () => {
  it("returns a stable token across calls for the same data root", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-paneltoken-"));
    try {
      initData(d);
      const t1 = resolvePanelToken(d);
      const t2 = resolvePanelToken(d);
      expect(t1).toBe(t2);
      expect(t1.length).toBeGreaterThanOrEqual(32);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("persists the seed file with owner-only (0600) permissions", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-paneltoken-mode-"));
    try {
      initData(d);
      resolvePanelToken(d);
      const p = join(d, "control", "panel.secret");
      expect(existsSync(p)).toBe(true);
      expect(statSync(p).mode & 0o777).toBe(0o600);
      expect(readFileSync(p, "utf8").trim().length).toBeGreaterThan(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("different data roots yield different tokens", () => {
    const a = mkdtempSync(join(tmpdir(), "janus-paneltoken-a-"));
    const b = mkdtempSync(join(tmpdir(), "janus-paneltoken-b-"));
    try {
      initData(a);
      initData(b);
      expect(resolvePanelToken(a)).not.toBe(resolvePanelToken(b));
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  });
});
