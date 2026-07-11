// engine/src/kernel/corpus/vaults.ts
//
// Vault mount registry (data/control/vaults.json) + resolveVaultPath, the
// SINGLE traversal chokepoint every corpus file access must pass through.
// Fail closed at every branch — mirrors the OUTBOX_ID_RE / credentials NAME_RE
// pattern in control/outbox.ts and control/credentials.ts.

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, sep } from "node:path";
import type { Realm } from "../realm.js";

const REALMS: Realm[] = ["business", "personal", "shared"];

export interface VaultConfig {
  name: string;        // /^[a-z0-9][a-z0-9-]{1,48}$/ — same shape as credentials NAME_RE
  path: string;        // absolute, must exist and be a directory at write AND read time
  realm: Realm;        // realm this vault is mounted into ("business" for lucas-core, Step 1)
  readonly: true;       // literal true; any other value fails parse (fail closed)
  exclude?: string[];  // extra dir basenames to skip, merged with DEFAULT_EXCLUDES
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

export function vaultsConfigPath(dataRoot: string): string {
  return join(dataRoot, "control", "vaults.json");
}

// Idempotent seed, same pattern as seedControlConfig (control/config.ts).
export function seedVaultsConfig(dataRoot: string): boolean {
  const p = vaultsConfigPath(dataRoot);
  if (existsSync(p)) return false;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ vaults: [] }, null, 2) + "\n", "utf8");
  return true;
}

export interface VaultSkip {
  name: string;
  path: string;
  reason: string;
}

export interface VaultsRead {
  vaults: VaultConfig[];
  skipped: VaultSkip[];
}

// Schema-level validation: a violation here is a corrupt or hostile config and
// always fails closed (throws). Mount availability is checked separately.
function validateVaultSchema(v: VaultConfig): void {
  if (!v || v.readonly !== true) {
    throw new Error(`invalid vault config: readonly must be literal true`);
  }
  if (typeof v.name !== "string" || !NAME_RE.test(v.name)) {
    throw new Error(`invalid vault name: ${v.name}`);
  }
  if (typeof v.path !== "string" || !isAbsolute(v.path)) {
    throw new Error(`invalid vault path (must be absolute): ${v.path}`);
  }
  if (!(REALMS as string[]).includes(v.realm)) throw new Error(`invalid vault realm: ${v.realm}`);
}

// Environmental check: the mount may be an external drive that simply is not
// plugged in right now. Returns why it is unusable, or null when it is fine.
function mountUnavailableReason(v: VaultConfig): string | null {
  let st;
  try {
    st = statSync(v.path);
  } catch {
    return "does not exist";
  }
  return st.isDirectory() ? null : "not a directory";
}

function validateVaultConfig(v: VaultConfig): void {
  validateVaultSchema(v);
  const reason = mountUnavailableReason(v);
  if (reason) throw new Error(`invalid vault path (${reason}): ${v.path}`);
}

// Reads the registry: fails closed on schema violations, but SKIPS (never
// throws on) a vault whose mount is currently unavailable — one unplugged
// drive must not take corpus access down for every other vault.
export function readVaultsChecked(dataRoot: string): VaultsRead {
  const p = vaultsConfigPath(dataRoot);
  if (!existsSync(p)) return { vaults: [], skipped: [] };
  const raw = JSON.parse(readFileSync(p, "utf8")) as { vaults?: unknown };
  const entries = Array.isArray(raw.vaults) ? (raw.vaults as VaultConfig[]) : [];
  for (const v of entries) validateVaultSchema(v);

  const checked = entries.map((v) => ({ vault: v, reason: mountUnavailableReason(v) }));
  return {
    vaults: checked.filter((c) => c.reason === null).map((c) => c.vault),
    skipped: checked
      .filter((c) => c.reason !== null)
      .map((c) => ({ name: c.vault.name, path: c.vault.path, reason: c.reason as string })),
  };
}

export function readVaults(dataRoot: string): VaultConfig[] {
  return readVaultsChecked(dataRoot).vaults;
}

export function writeVaults(dataRoot: string, vaults: VaultConfig[]): void {
  for (const v of vaults) validateVaultConfig(v);
  const p = vaultsConfigPath(dataRoot);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ vaults }, null, 2) + "\n", "utf8");
}

export function vaultsForRealm(vaults: VaultConfig[], realm: Realm): VaultConfig[] {
  return vaults.filter((v) => v.realm === realm || v.realm === "shared");
}

// ── resolveVaultPath — THE traversal chokepoint ─────────────────────────────
//
// Every corpus file access (walker enumeration excepted) goes through this.
export function resolveVaultPath(vaults: VaultConfig[], vaultName: string, relPath: string): string {
  const vault = vaults.find((v) => v.name === vaultName);
  if (!vault) throw new Error(`unknown vault: ${vaultName}`);
  if (relPath.length === 0) throw new Error("invalid path: empty");
  if (relPath.includes("\0")) throw new Error("invalid path: contains NUL byte");
  if (relPath.includes("\\")) throw new Error("invalid path: contains backslash");
  if (isAbsolute(relPath)) throw new Error(`invalid path: absolute paths not allowed (${relPath})`);
  for (const seg of relPath.split("/")) {
    if (seg === "." || seg === "..") throw new Error(`invalid path: traversal segment "${seg}"`);
  }
  const candidate = join(vault.path, relPath);
  if (!existsSync(candidate)) {
    throw new Error(`invalid path (not found) in vault "${vaultName}": ${relPath}`);
  }
  const realRoot = realpathSync(vault.path);
  const real = realpathSync(candidate);
  if (real !== realRoot && !real.startsWith(realRoot + sep)) {
    throw new Error(`path escapes vault (outside mount): ${relPath}`);
  }
  return candidate;
}
