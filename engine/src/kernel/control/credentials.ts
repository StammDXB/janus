import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Realm, assertNoCrossRealm } from "../realm.js";
import type { KeychainPort } from "./keychain.js";
import { containsSecret } from "../memory/gate.js";

export type CredentialStatus = "requested" | "granted" | "revoked";

// A credential is a metadata OBJECT. The secret VALUE never lives here — only a
// Keychain reference (service + account). The secret lives only in the Keychain.
export interface CredentialRef {
  name: string;
  realm: Realm;
  service: string;
  account: string;
  scope: string;
  autonomyLevel: string;
  status: CredentialStatus;
  requestedAt: string;
  grantedAt?: string;
  revokedAt?: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

export function credentialsDir(dataRoot: string, realm: Realm): string {
  return join(dataRoot, "control", "credentials", realm);
}

export function credentialPath(dataRoot: string, realm: Realm, name: string): string {
  if (!NAME_RE.test(name)) throw new Error(`invalid credential name: ${name}`);
  return join(credentialsDir(dataRoot, realm), `${name}.json`);
}

function writeCredential(dataRoot: string, ref: CredentialRef): void {
  const dir = credentialsDir(dataRoot, ref.realm);
  assertNoCrossRealm(dir, ref.realm, dataRoot);
  mkdirSync(dir, { recursive: true });
  writeFileSync(credentialPath(dataRoot, ref.realm, ref.name), JSON.stringify(ref, null, 2) + "\n", "utf8");
}

export function readCredential(dataRoot: string, realm: Realm, name: string): CredentialRef {
  return JSON.parse(readFileSync(credentialPath(dataRoot, realm, name), "utf8")) as CredentialRef;
}

export function listCredentials(dataRoot: string, realm: Realm): CredentialRef[] {
  const dir = credentialsDir(dataRoot, realm);
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".json")); }
  catch { return []; }
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as CredentialRef);
}

export function requestCredential(
  dataRoot: string,
  args: { name: string; realm: Realm; service: string; account: string; scope: string; autonomyLevel: string },
  now: string,
): CredentialRef {
  if (!NAME_RE.test(args.name)) throw new Error(`invalid credential name: ${args.name}`);
  const ref: CredentialRef = {
    name: args.name, realm: args.realm, service: args.service, account: args.account,
    scope: args.scope, autonomyLevel: args.autonomyLevel, status: "requested", requestedAt: now,
  };
  writeCredential(dataRoot, ref);
  return ref;
}

export function grantCredential(
  dataRoot: string,
  keychain: KeychainPort,
  args: { name: string; realm: Realm; secret: string },
  now: string,
): CredentialRef {
  const existing = readCredential(dataRoot, args.realm, args.name);
  const granted: CredentialRef = { ...existing, status: "granted", grantedAt: now };
  // Defensive floor: the metadata object we persist must never contain a secret.
  if (containsSecret(JSON.stringify(granted))) {
    throw new Error("credential metadata contains a secret — refusing to persist");
  }
  keychain.setSecret(existing.service, existing.account, args.secret); // secret lands ONLY here
  writeCredential(dataRoot, granted);
  return granted;
}

export function getCredentialSecret(
  dataRoot: string,
  keychain: KeychainPort,
  realm: Realm,
  name: string,
): string | null {
  const ref = readCredential(dataRoot, realm, name);
  return keychain.getSecret(ref.service, ref.account);
}

export function revokeCredential(
  dataRoot: string,
  keychain: KeychainPort,
  realm: Realm,
  name: string,
  now: string,
): CredentialRef {
  const existing = readCredential(dataRoot, realm, name);
  keychain.deleteSecret(existing.service, existing.account); // fail-safe: no-op if absent
  const revoked: CredentialRef = { ...existing, status: "revoked", revokedAt: now };
  writeCredential(dataRoot, revoked);
  return revoked;
}
