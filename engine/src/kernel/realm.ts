import { resolve, join } from "node:path";
import { credentialsDir } from "./control/paths.js";

export type Realm = "business" | "personal" | "shared";
const REALMS: Realm[] = ["business", "personal", "shared"];

// Execution realms are a strict subset of Realm — "shared" is a memory-storage
// scope only; it is NOT a valid execution target (the two-face model requires
// exactly business or personal for running agents).
const EXECUTION_REALMS: Realm[] = ["business", "personal"];

export function resolveRealm(input: string): Realm {
  const r = input.trim().toLowerCase();
  if ((EXECUTION_REALMS as string[]).includes(r)) return r as Realm;
  if ((REALMS as string[]).includes(r)) {
    throw new Error(`Realm "${r}" is a memory-storage scope, not an execution realm. Valid execution realms: ${EXECUTION_REALMS.join(", ")}.`);
  }
  throw new Error(`Unknown realm: "${input}". Valid execution realms: ${EXECUTION_REALMS.join(", ")}.`);
}

export function realmPaths(dataRoot: string, realm: Realm) {
  return {
    foundation: join(dataRoot, "foundation", realm),
    memory: join(dataRoot, "memory", realm),
    work: join(dataRoot, "realms", realm),
  };
}

export function assertNoCrossRealm(path: string, realm: Realm, dataRoot: string): void {
  const others = REALMS.filter((r) => r !== realm);
  const abs = resolve(path);
  for (const other of others) {
    const otherRoots = [
      resolve(join(dataRoot, "foundation", other)),
      resolve(join(dataRoot, "memory", other)),
      resolve(join(dataRoot, "realms", other)),
      resolve(join(dataRoot, "skills", other)),
      resolve(join(dataRoot, "scratch", "skills", other)),
      resolve(join(credentialsDir(), other)),
      resolve(join(dataRoot, "outbox", other)),
      resolve(join(dataRoot, "integrations", other)),
    ];
    if (otherRoots.some((root) => abs === root || abs.startsWith(root + "/"))) {
      throw new Error(`Cross-realm access blocked: ${abs} is in "${other}" but realm is "${realm}".`);
    }
  }
}
