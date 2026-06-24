import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  loadRegistry, findRegistryEntry, appendRegistryEntry, sha256Hex, verifyIntegrity,
  type RegistryEntry,
} from "../src/kernel/integrations/registry.js";

const NOW = "2026-06-23T10:00:00Z";
function tmp() { return mkdtempSync(join(tmpdir(), "janus-reg-")); }
function entry(over: Partial<RegistryEntry> = {}): RegistryEntry {
  return { id: "apple-reminders", kind: "osascript", version: "1.0.0",
    sha256: sha256Hex("ARTIFACT"), source: "local:apple.ts", vettedAt: NOW, ...over };
}

describe("integration registry", () => {
  it("returns [] when no registry file exists", () => {
    const d = tmp();
    try { expect(loadRegistry(d)).toEqual([]); } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("appends, finds, and replaces-by-id", () => {
    const d = tmp();
    try {
      appendRegistryEntry(d, entry());
      expect(findRegistryEntry(d, "apple-reminders")?.version).toBe("1.0.0");
      appendRegistryEntry(d, entry({ version: "1.1.0" }));
      expect(loadRegistry(d).length).toBe(1);
      expect(findRegistryEntry(d, "apple-reminders")?.version).toBe("1.1.0");
      expect(findRegistryEntry(d, "nope")).toBeNull();
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("verifyIntegrity passes on a matching hash and fails on a mismatch", () => {
    const e = entry({ sha256: sha256Hex("ARTIFACT") });
    expect(verifyIntegrity(e, "ARTIFACT").ok).toBe(true);
    const bad = verifyIntegrity(e, "TAMPERED");
    expect(bad.ok).toBe(false);
    expect(bad.reason).toMatch(/hash mismatch/);
  });
});
