import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { Realm } from "../realm.js";
import type { MemoryType, Provenance } from "./record.js";
import type { Scorer } from "./scorer.js";
import { makeId, writeMemoryFile } from "./record.js";
import { gateMemoryWrite } from "./gate.js";
import { reindexMemory, searchIndex, indexPath } from "./index-db.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface RememberArgs {
  dataRoot: string;
  realm: Realm;
  body: string;
  mtype: MemoryType;
  provenance: Provenance;
  tags?: string[];
  tier?: "recall" | "archival";
  now: string;
  scorer: Scorer;
  skipReindex?: boolean;
}

export interface RememberResult {
  written: boolean;
  path?: string;
  reason: string;
}

// ── Normalization helper ───────────────────────────────────────────────────

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

// ── Slug helper ───────────────────────────────────────────────────────────

function slugFromBody(body: string): string {
  return body
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

// ── rememberMemory ─────────────────────────────────────────────────────────

export async function rememberMemory(args: RememberArgs): Promise<RememberResult> {
  const { dataRoot, realm, body, mtype, provenance, tags = [], tier, now, scorer, skipReindex = false } = args;

  // 1. Gate check
  const gate = await gateMemoryWrite({ body, mtype, provenance, realm }, scorer);
  if (!gate.admit) {
    return { written: false, reason: gate.reason };
  }

  // 2. Dedup check — only if index exists
  if (existsSync(indexPath(dataRoot))) {
    const hits = searchIndex(dataRoot, realm, body, 1);
    if (hits.length > 0 && normalize(hits[0].body) === normalize(body)) {
      return { written: false, reason: "duplicate" };
    }
  }

  // 3. Build record and write
  const defaultTier = mtype === "episodic" ? "recall" : "archival";
  const hash8 = createHash("sha256").update(body).digest("hex").slice(0, 8);
  const id = makeId(now.slice(0, 10), slugFromBody(body)) + "-" + hash8;

  const rec = {
    id,
    created: now,
    tier: tier ?? defaultTier,
    mtype,
    realm,
    importance: gate.importance,
    provenance,
    tags,
    body,
  };

  const path = writeMemoryFile(dataRoot, rec);

  // 4. Reindex (skipped when caller will do a final reindex itself)
  if (!skipReindex) reindexMemory(dataRoot);

  return { written: true, path, reason: "admitted" };
}
