import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Realm, assertNoCrossRealm } from "../realm.js";

export type IntegrationStatus = "installed" | "revoked";

// A typed, realm-partitioned reference to an installed integration. Carries only
// metadata + a foreign key into the curated registry — never a secret.
export interface IntegrationRef {
  name: string;          // slug (== registryId by convention for Apple surfaces)
  realm: Realm;
  registryId: string;    // FK into integrations/registry.json
  surface: string;       // human label, e.g. "reminders"
  scopes: string;        // what it may do, e.g. "read,create"
  autonomyDial: string;  // A0-A5
  status: IntegrationStatus;
  installedAt: string;
  revokedAt?: string;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;

export function integrationsDir(dataRoot: string, realm: Realm): string {
  return join(dataRoot, "integrations", realm);
}

export function integrationPath(dataRoot: string, realm: Realm, name: string): string {
  if (!NAME_RE.test(name)) throw new Error(`invalid integration name: ${name}`);
  return join(integrationsDir(dataRoot, realm), `${name}.json`);
}

export function writeIntegration(dataRoot: string, ref: IntegrationRef): void {
  const dir = integrationsDir(dataRoot, ref.realm);
  assertNoCrossRealm(dir, ref.realm, dataRoot);
  mkdirSync(dir, { recursive: true });
  writeFileSync(integrationPath(dataRoot, ref.realm, ref.name), JSON.stringify(ref, null, 2) + "\n", "utf8");
}

export function readIntegration(dataRoot: string, realm: Realm, name: string): IntegrationRef {
  return JSON.parse(readFileSync(integrationPath(dataRoot, realm, name), "utf8")) as IntegrationRef;
}

export function listIntegrations(dataRoot: string, realm: Realm): IntegrationRef[] {
  const dir = integrationsDir(dataRoot, realm);
  let files: string[];
  try { files = readdirSync(dir).filter((f) => f.endsWith(".json")); }
  catch { return []; }
  return files.map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as IntegrationRef);
}
