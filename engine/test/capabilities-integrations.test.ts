// engine/test/capabilities-integrations.test.ts
// VERIFY: capabilities.list must reflect ground truth — its description promises
// "tools, durable skills, and active integrations", so the integrations must appear.
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";
import { writeIntegration } from "../src/kernel/integrations/integration.js";

const NOW = "2026-06-26T00:00:00Z";

function ctx(dataRoot: string): ToolCtx {
  return { dataRoot, realm: "business", now: NOW };
}

function capabilitiesTool() {
  const t = V1_TOOLS.find((x) => x.name === "capabilities.list");
  if (!t) throw new Error("capabilities.list not in V1_TOOLS");
  return t;
}

describe("capabilities.list reflects integration ground truth", () => {
  it("includes an installed integration in the integrations array", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-caps-"));
    try {
      initData(d);
      writeIntegration(d, {
        name: "apple-reminders",
        realm: "business",
        registryId: "apple-reminders",
        surface: "reminders",
        scopes: "read,create",
        autonomyDial: "A1",
        status: "installed",
        installedAt: NOW,
      });
      const res = await capabilitiesTool().handler({}, ctx(d));
      expect(res.ok).toBe(true);
      const data = res.data as { integrations: { name: string; status: string; surface: string }[] };
      expect(Array.isArray(data.integrations)).toBe(true);
      expect(
        data.integrations.some((i) => i.name === "apple-reminders" && i.status === "installed"),
      ).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("returns an empty integrations array when none are installed", async () => {
    const d = mkdtempSync(join(tmpdir(), "janus-caps-empty-"));
    try {
      initData(d);
      const res = await capabilitiesTool().handler({}, ctx(d));
      expect(res.ok).toBe(true);
      const data = res.data as { integrations: unknown[]; tools: unknown[]; skills: unknown[] };
      expect(Array.isArray(data.integrations)).toBe(true);
      expect(data.integrations.length).toBe(0);
      // existing contract preserved
      expect(Array.isArray(data.tools)).toBe(true);
      expect(Array.isArray(data.skills)).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
