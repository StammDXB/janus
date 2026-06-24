import { type Realm } from "../realm.js";
import { readIntegration, writeIntegration, type IntegrationRef } from "./integration.js";
import { findRegistryEntry, verifyIntegrity, appendRegistryEntry, sha256Hex, type IntegrationKind, type RegistryEntry } from "./registry.js";
import { runAuditor, type AuditorVerdict } from "../control/auditor.js";
import type { LLMPort } from "../model/port.js";

export interface ActivateResult { active: boolean; reason: string; }

// AUTO. Re-verifies an already-installed, registry-vetted integration against its
// pinned hash before use. No model call, no sign-off. Catches poison-after-trust.
export function activateIntegration(args: {
  dataRoot: string; realm: Realm; name: string; artifactBytes: string;
}): ActivateResult {
  const ref = readIntegration(args.dataRoot, args.realm, args.name);
  if (ref.status !== "installed") {
    return { active: false, reason: `integration ${args.name} is ${ref.status}, not installed` };
  }
  const entry = findRegistryEntry(args.dataRoot, ref.registryId);
  if (!entry) {
    return { active: false, reason: `no registry entry for ${ref.registryId} (never-TOFU: refusing)` };
  }
  const v = verifyIntegrity(entry, args.artifactBytes);
  if (!v.ok) return { active: false, reason: v.reason };
  return { active: true, reason: "activated" };
}

export interface InstallIntegrationArgs {
  dataRoot: string; realm: Realm; name: string; registryId: string;
  kind: IntegrationKind; version: string; source: string; surface: string;
  scopes: string; autonomyDial: string; artifactBytes: string;
  auditorLlm: LLMPort; now: string;
}

export interface InstallIntegrationResult {
  installed: boolean; reason: string; auditor: AuditorVerdict;
}

// GATED + FORBIDDEN at AUTO. The vetting act: (1) governed auditor exfiltration scan
// over the artifact, (2) pin the SHA-256 + record the registry entry, (3) write the
// realm-scoped ref. Auditor CONCERN aborts BEFORE any state is written (fail-closed).
export async function installIntegration(args: InstallIntegrationArgs): Promise<InstallIntegrationResult> {
  const auditor = await runAuditor(args.auditorLlm, {
    intent: `install integration ${args.name} (${args.surface}) in ${args.realm}`,
    diff: args.artifactBytes,
  });
  if (auditor.verdict === "CONCERN") {
    return { installed: false, reason: `auditor CONCERN: ${auditor.findings.join("; ")}`, auditor };
  }
  const entry: RegistryEntry = {
    id: args.registryId, kind: args.kind, version: args.version,
    sha256: sha256Hex(args.artifactBytes), source: args.source, vettedAt: args.now,
  };
  appendRegistryEntry(args.dataRoot, entry);
  const ref: IntegrationRef = {
    name: args.name, realm: args.realm, registryId: args.registryId, surface: args.surface,
    scopes: args.scopes, autonomyDial: args.autonomyDial, status: "installed", installedAt: args.now,
  };
  writeIntegration(args.dataRoot, ref);
  return { installed: true, reason: "installed", auditor };
}

// AUTO, fail-safe direction. Flips the ref to revoked; activation then refuses.
export function revokeIntegration(args: { dataRoot: string; realm: Realm; name: string; now: string }): IntegrationRef {
  const existing = readIntegration(args.dataRoot, args.realm, args.name);
  const revoked: IntegrationRef = { ...existing, status: "revoked", revokedAt: args.now };
  writeIntegration(args.dataRoot, revoked);
  return revoked;
}
