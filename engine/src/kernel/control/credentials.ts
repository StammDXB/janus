import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Realm } from "../realm.js";
import { credentialsDir as controlCredentialsRoot } from "./paths.js";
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
const ALL_REALMS: Realm[] = ["business", "personal", "shared"];

export function credentialsDir(realm: Realm): string {
  return join(controlCredentialsRoot(), realm);
}

export function credentialPath(realm: Realm, name: string): string {
  if (!NAME_RE.test(name)) throw new Error(`invalid credential name: ${name}`);
  return join(credentialsDir(realm), `${name}.json`);
}

// Realm containment for the credentials root itself. This can no longer thread
// a dataRoot (the credentials root lives under JANUS_CONTROL_HOME, not any
// realm's dataRoot), so it compares directly against the other realms' roots
// under controlCredentialsRoot(). realm.ts's assertNoCrossRealm covers the
// broader dataRoot-relative surface (foundation/memory/realms/etc) and, via
// control/paths.ts, now also guards this same credentials root.
function assertCredentialRealmContainment(dir: string, realm: Realm): void {
  const abs = resolve(dir);
  const others = ALL_REALMS.filter((r) => r !== realm);
  for (const other of others) {
    const otherRoot = resolve(credentialsDir(other));
    if (abs === otherRoot || abs.startsWith(otherRoot + "/")) {
      throw new Error(`Cross-realm access blocked: ${abs} is in "${other}" but realm is "${realm}".`);
    }
  }
}

function writeCredential(ref: CredentialRef): void {
  const dir = credentialsDir(ref.realm);
  assertCredentialRealmContainment(dir, ref.realm);
  mkdirSync(dir, { recursive: true });
  writeFileSync(credentialPath(ref.realm, ref.name), JSON.stringify(ref, null, 2) + "\n", "utf8");
}

export function readCredential(realm: Realm, name: string): CredentialRef {
  return JSON.parse(readFileSync(credentialPath(realm, name), "utf8")) as CredentialRef;
}

export function listCredentials(realm: Realm): CredentialRef[] {
  const dir = credentialsDir(realm);
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".json")); }
  catch { return []; }
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as CredentialRef);
}

export function requestCredential(
  args: { name: string; realm: Realm; service: string; account: string; scope: string; autonomyLevel: string },
  now: string,
): CredentialRef {
  if (!NAME_RE.test(args.name)) throw new Error(`invalid credential name: ${args.name}`);
  const ref: CredentialRef = {
    name: args.name, realm: args.realm, service: args.service, account: args.account,
    scope: args.scope, autonomyLevel: args.autonomyLevel, status: "requested", requestedAt: now,
  };
  writeCredential(ref);
  return ref;
}

export function grantCredential(
  keychain: KeychainPort,
  args: { name: string; realm: Realm; secret: string },
  now: string,
): CredentialRef {
  const existing = readCredential(args.realm, args.name);
  const granted: CredentialRef = { ...existing, status: "granted", grantedAt: now };
  // Defensive floor: the metadata object we persist must never contain a secret.
  if (containsSecret(JSON.stringify(granted))) {
    throw new Error("credential metadata contains a secret — refusing to persist");
  }
  keychain.setSecret(existing.service, existing.account, args.secret); // secret lands ONLY here
  writeCredential(granted);
  return granted;
}

export function getCredentialSecret(
  keychain: KeychainPort,
  realm: Realm,
  name: string,
): string | null {
  const ref = readCredential(realm, name);
  return keychain.getSecret(ref.service, ref.account);
}

export function revokeCredential(
  keychain: KeychainPort,
  realm: Realm,
  name: string,
  now: string,
): CredentialRef {
  const existing = readCredential(realm, name);
  keychain.deleteSecret(existing.service, existing.account); // fail-safe: no-op if absent
  const revoked: CredentialRef = { ...existing, status: "revoked", revokedAt: now };
  writeCredential(revoked);
  return revoked;
}
