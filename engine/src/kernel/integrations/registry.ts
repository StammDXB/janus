import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type IntegrationKind = "osascript" | "mcp";

// A registry entry is a vetted, version-pinned, hash-anchored allow-list row.
// Never-TOFU: an integration absent from this list cannot be activated.
export interface RegistryEntry {
  id: string;
  kind: IntegrationKind;
  version: string;
  sha256: string;   // integrity hash of the artifact bytes (the surface template)
  source: string;   // provenance (local module path or package spec)
  vettedAt: string; // ISO timestamp the entry was reviewed + recorded
}

export function registryPath(dataRoot: string): string {
  return join(dataRoot, "integrations", "registry.json");
}

export function loadRegistry(dataRoot: string): RegistryEntry[] {
  const p = registryPath(dataRoot);
  if (!existsSync(p)) return [];
  try {
    const parsed = JSON.parse(readFileSync(p, "utf8"));
    return Array.isArray(parsed) ? (parsed as RegistryEntry[]) : [];
  } catch {
    return []; // fail-closed: a corrupt registry vets nothing
  }
}

export function findRegistryEntry(dataRoot: string, id: string): RegistryEntry | null {
  return loadRegistry(dataRoot).find((e) => e.id === id) ?? null;
}

export function appendRegistryEntry(dataRoot: string, entry: RegistryEntry): RegistryEntry[] {
  const current = loadRegistry(dataRoot);
  const next = [...current.filter((e) => e.id !== entry.id), entry];
  const p = registryPath(dataRoot);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

export function sha256Hex(bytes: string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyIntegrity(entry: RegistryEntry, artifactBytes: string): { ok: boolean; reason: string } {
  const actual = sha256Hex(artifactBytes);
  if (actual !== entry.sha256) {
    return { ok: false, reason: `hash mismatch for ${entry.id}: expected ${entry.sha256.slice(0, 12)}…, got ${actual.slice(0, 12)}…` };
  }
  return { ok: true, reason: "hash verified" };
}
