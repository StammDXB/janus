// janus/engine/test/init.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, existsSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";

describe("janus init", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-")); });

  it("creates the data tree from seed", () => {
    const res = initData(dataRoot);
    expect(existsSync(join(dataRoot, "constitution/constitution.md"))).toBe(true);
    expect(existsSync(join(dataRoot, "foundation/business"))).toBe(true);
    expect(existsSync(join(dataRoot, "foundation/personal"))).toBe(true);
    expect(existsSync(join(dataRoot, "realms/business"))).toBe(true);
    expect(existsSync(join(dataRoot, "realms/personal"))).toBe(true);
    expect(res.created.some((p) => p.endsWith("integrations/business/"))).toBe(true);
    expect(res.created.some((p) => p.endsWith("integrations/personal/"))).toBe(true);
    expect(res.created.some((p) => p.endsWith("control/schedule/"))).toBe(true);
    expect(res.created).toContain("control/model-policy.json");
    expect(res.created.length).toBeGreaterThan(0);
  });

  it("is idempotent and never overwrites existing files", () => {
    initData(dataRoot);
    const path = join(dataRoot, "constitution/constitution.md");
    writeFileSync(path, "EDITED BY OWNER");
    const res = initData(dataRoot);
    expect(readFileSync(path, "utf8")).toBe("EDITED BY OWNER");
    expect(res.skipped).toContain("constitution/constitution.md");
  });

  it("seeds a valid default panel.layout.json", async () => {
    const { mkdtempSync, rmSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { initData } = await import("../src/cli/init.js");
    const { parseLayout, validateLayout } = await import("../src/kernel/panel/layout.js");
    const d = mkdtempSync(join(tmpdir(), "janus-init-panel-"));
    try {
      initData(d);
      const raw = readFileSync(join(d, "control", "panel.layout.json"), "utf8");
      expect(validateLayout(parseLayout(raw)).ok).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
