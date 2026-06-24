import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  writeIntegration, readIntegration, listIntegrations, integrationPath, type IntegrationRef,
} from "../src/kernel/integrations/integration.js";

const NOW = "2026-06-23T10:00:00Z";
function tmp() { return mkdtempSync(join(tmpdir(), "janus-int-")); }
function ref(over: Partial<IntegrationRef> = {}): IntegrationRef {
  return { name: "apple-reminders", realm: "business", registryId: "apple-reminders",
    surface: "reminders", scopes: "read,create", autonomyDial: "A1",
    status: "installed", installedAt: NOW, ...over };
}

describe("integration ref", () => {
  it("round-trips a ref and lists it", () => {
    const d = tmp();
    try {
      writeIntegration(d, ref());
      expect(readIntegration(d, "business", "apple-reminders").surface).toBe("reminders");
      expect(listIntegrations(d, "business").map((r) => r.name)).toContain("apple-reminders");
      expect(listIntegrations(d, "personal")).toEqual([]);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("rejects a path-traversal name", () => {
    const d = tmp();
    try { expect(() => integrationPath(d, "business", "../personal/x")).toThrow(/invalid integration name/); }
    finally { rmSync(d, { recursive: true, force: true }); }
  });
});
