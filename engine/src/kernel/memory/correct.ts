import { readFileSync, rmSync } from "node:fs";
import type { Realm } from "../realm.js";
import { type MemoryTier, parseMemory } from "./record.js";
import { listMemoryFiles } from "./record.js";
import { reindexMemory } from "./index-db.js";
import { rememberMemory } from "./remember.js";
import { containsSecret } from "./gate.js";
import type { Scorer } from "./scorer.js";

export const PROTECTED_TAGS: readonly string[] = ["safety", "constitution"];

const TIERS: MemoryTier[] = ["core", "recall", "archival"];

export class ProtectedMemoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtectedMemoryError";
  }
}

export function findMemoryFile(
  dataRoot: string,
  realm: Realm,
  id: string,
): { path: string; tier: MemoryTier } | null {
  for (const tier of TIERS) {
    const hit = listMemoryFiles(dataRoot, realm, tier).find((f) => f.endsWith(`/${id}.md`));
    if (hit) return { path: hit, tier };
  }
  return null;
}

function assertNotProtected(path: string, id: string): void {
  const rec = parseMemory(readFileSync(path, "utf8"), id);
  const protectedTag = rec.tags.find((t) => PROTECTED_TAGS.includes(t));
  if (protectedTag) {
    throw new ProtectedMemoryError(`memory "${id}" is protected (tag "${protectedTag}") — forget refused`);
  }
}

export function forgetMemory(
  dataRoot: string,
  realm: Realm,
  id: string,
): { forgotten: boolean; path: string; tier: MemoryTier } {
  const found = findMemoryFile(dataRoot, realm, id);
  if (!found) throw new Error(`memory not found: ${id} (realm ${realm})`);
  assertNotProtected(found.path, id);
  rmSync(found.path);
  reindexMemory(dataRoot); // canonical: rebuild the derived index from files
  return { forgotten: true, path: found.path, tier: found.tier };
}

export async function supersedeMemory(args: {
  dataRoot: string;
  realm: Realm;
  id: string;
  newBody: string;
  now: string;
  scorer: Scorer;
}): Promise<{ oldId: string; newId: string; newPath: string }> {
  const { dataRoot, realm, id, newBody, now, scorer } = args;
  const found = findMemoryFile(dataRoot, realm, id);
  if (!found) throw new Error(`memory not found: ${id} (realm ${realm})`);
  assertNotProtected(found.path, id);
  if (containsSecret(newBody)) throw new Error("secret detected in correction — refusing to supersede");

  // Write the correction FIRST (no data-loss window). Dedup is exact-match only,
  // so a corrected (different) body never dedups against the stale old record.
  // skipReindex=true: we do a single final reindex after rmSync so the index
  // reflects the correct final state (old gone, correction present).
  const written = await rememberMemory({
    dataRoot, realm, body: newBody, mtype: "semantic", provenance: "user", now, scorer,
    skipReindex: true,
  });
  if (!written.written || !written.path) {
    throw new Error(`supersede failed to write the correction: ${written.reason}`);
  }
  const newId = written.path.split("/").pop()!.replace(/\.md$/, "");
  rmSync(found.path);
  reindexMemory(dataRoot); // rebuild the derived index from files (old gone, correction present)
  return { oldId: id, newId, newPath: written.path };
}
