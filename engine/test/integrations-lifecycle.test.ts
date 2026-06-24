import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { activateIntegration, installIntegration, revokeIntegration } from "../src/kernel/integrations/lifecycle.js";
import { writeIntegration, readIntegration } from "../src/kernel/integrations/integration.js";
import { appendRegistryEntry, sha256Hex, findRegistryEntry } from "../src/kernel/integrations/registry.js";
import type { LLMPort } from "../src/kernel/model/port.js";

// Minimal fake LLM returning a fixed completion (used to drive the auditor verdict).
function fakeLlm(text: string): LLMPort {
  return { async complete() { return { text, model: "fake" }; } };
}

const NOW = "2026-06-23T10:00:00Z";
const ARTIFACT = "osascript-template-bytes";
function tmp() { return mkdtempSync(join(tmpdir(), "janus-act-")); }

describe("activateIntegration (AUTO)", () => {
  it("activates an installed, registry-vetted, hash-matching integration", () => {
    const d = tmp();
    try {
      appendRegistryEntry(d, { id: "apple-reminders", kind: "osascript", version: "1.0.0",
        sha256: sha256Hex(ARTIFACT), source: "local", vettedAt: NOW });
      writeIntegration(d, { name: "apple-reminders", realm: "business", registryId: "apple-reminders",
        surface: "reminders", scopes: "read,create", autonomyDial: "A1", status: "installed", installedAt: NOW });
      const r = activateIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", artifactBytes: ARTIFACT });
      expect(r.active).toBe(true);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("refuses when the integration is not in the registry (never-TOFU)", () => {
    const d = tmp();
    try {
      writeIntegration(d, { name: "apple-reminders", realm: "business", registryId: "apple-reminders",
        surface: "reminders", scopes: "read,create", autonomyDial: "A1", status: "installed", installedAt: NOW });
      const r = activateIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", artifactBytes: ARTIFACT });
      expect(r.active).toBe(false);
      expect(r.reason).toMatch(/registry/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("refuses on a hash mismatch (poison-after-trust)", () => {
    const d = tmp();
    try {
      appendRegistryEntry(d, { id: "apple-reminders", kind: "osascript", version: "1.0.0",
        sha256: sha256Hex(ARTIFACT), source: "local", vettedAt: NOW });
      writeIntegration(d, { name: "apple-reminders", realm: "business", registryId: "apple-reminders",
        surface: "reminders", scopes: "read,create", autonomyDial: "A1", status: "installed", installedAt: NOW });
      const r = activateIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", artifactBytes: "TAMPERED" });
      expect(r.active).toBe(false);
      expect(r.reason).toMatch(/hash mismatch/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("refuses a revoked integration", () => {
    const d = tmp();
    try {
      appendRegistryEntry(d, { id: "apple-reminders", kind: "osascript", version: "1.0.0",
        sha256: sha256Hex(ARTIFACT), source: "local", vettedAt: NOW });
      writeIntegration(d, { name: "apple-reminders", realm: "business", registryId: "apple-reminders",
        surface: "reminders", scopes: "read,create", autonomyDial: "A1", status: "revoked", installedAt: NOW, revokedAt: NOW });
      const r = activateIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", artifactBytes: ARTIFACT });
      expect(r.active).toBe(false);
      expect(r.reason).toMatch(/revoked|not installed/);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});

describe("installIntegration (GATED) + revoke", () => {
  it("installs after an auditor PASS: writes registry entry + ref, then activate succeeds", async () => {
    const d = tmp();
    try {
      const res = await installIntegration({
        dataRoot: d, realm: "business", name: "apple-reminders", registryId: "apple-reminders",
        kind: "osascript", version: "1.0.0", source: "local:apple.ts", surface: "reminders",
        scopes: "read,create", autonomyDial: "A1", artifactBytes: ARTIFACT,
        auditorLlm: fakeLlm('{"verdict":"PASS"}'), now: NOW,
      });
      expect(res.installed).toBe(true);
      expect(findRegistryEntry(d, "apple-reminders")?.sha256).toBe(sha256Hex(ARTIFACT));
      expect(readIntegration(d, "business", "apple-reminders").status).toBe("installed");
      expect(activateIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", artifactBytes: ARTIFACT }).active).toBe(true);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("refuses to install on auditor CONCERN: no registry entry, no ref", async () => {
    const d = tmp();
    try {
      const res = await installIntegration({
        dataRoot: d, realm: "business", name: "apple-reminders", registryId: "apple-reminders",
        kind: "osascript", version: "1.0.0", source: "local", surface: "reminders",
        scopes: "read,create", autonomyDial: "A1", artifactBytes: ARTIFACT,
        auditorLlm: fakeLlm('{"verdict":"CONCERN","reason":"exfiltration pattern"}'), now: NOW,
      });
      expect(res.installed).toBe(false);
      expect(res.auditor.verdict).toBe("CONCERN");
      expect(findRegistryEntry(d, "apple-reminders")).toBeNull();
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("revoke flips status to revoked (AUTO, fail-safe) and blocks activation", async () => {
    const d = tmp();
    try {
      await installIntegration({
        dataRoot: d, realm: "business", name: "apple-reminders", registryId: "apple-reminders",
        kind: "osascript", version: "1.0.0", source: "local", surface: "reminders",
        scopes: "read,create", autonomyDial: "A1", artifactBytes: ARTIFACT,
        auditorLlm: fakeLlm('{"verdict":"PASS"}'), now: NOW,
      });
      const r = revokeIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", now: NOW });
      expect(r.status).toBe("revoked");
      expect(activateIntegration({ dataRoot: d, realm: "business", name: "apple-reminders", artifactBytes: ARTIFACT }).active).toBe(false);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
});
