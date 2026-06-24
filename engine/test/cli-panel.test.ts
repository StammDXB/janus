// engine/test/cli-panel.test.ts
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildProgram } from "../src/cli/janus.js";

describe("janus panel render", () => {
  it("writes a valid HTML cockpit from the seeded layout", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-cli-panel-"));
    try {
      initData(d);
      const orig = console.log; console.log = (() => {}) as typeof console.log;
      try {
        await buildProgram().parseAsync(["node", "janus", "panel", "render", "--data", d]);
      } finally { console.log = orig; }
      const out = join(d, "control", "panel.html");
      expect(existsSync(out)).toBe(true);
      const html = readFileSync(out, "utf8");
      expect(html).toMatch(/^<!doctype html>/i);
      expect(html).toContain("Janus Control Panel");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
