import { existsSync, readFileSync } from "node:fs";
import type { Realm } from "../realm.js";
import { type MemoryRecord, listMemoryFiles, parseMemory } from "./record.js";
import { type SearchHit, indexPath, searchIndex } from "./index-db.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface RetrieveResult {
  core: MemoryRecord[];
  relevant: SearchHit[];
}

// ── compositeScore ─────────────────────────────────────────────────────────
//
// Blends three signals into a single ranking score (higher = more useful):
//   relevance = s / (1 + s) where s = max(0, -bm25)
//     SQLite FTS5 bm25() is NEGATIVE and more-negative-is-better, so s >= 0
//     grows with match quality. s/(1+s) is monotone increasing in s
//     (d/ds = 1/(1+s)^2 > 0), bounded in [0,1), and exactly 0 for a
//     non-match (bm25 >= 0). Deliberately NOT rank-relative min-max over the
//     candidate set: that would score the best of an all-garbage set at 1.0.
//   imp       = importance / 10          — normalised 0-1
//   recency   = exp(-ageDays / 30)       — half-life ≈ 30 days
//   score     = 0.5*relevance + 0.3*imp + 0.2*recency

export function compositeScore(hit: SearchHit, now: string): number {
  const s = Math.max(0, -hit.bm25);
  const relevance = s / (1 + s);
  const imp = hit.importance / 10;
  const ageDays = Math.max(0, (Date.parse(now) - Date.parse(hit.created)) / 86_400_000);
  const recency = Math.exp(-ageDays / 30);
  return 0.5 * relevance + 0.3 * imp + 0.2 * recency;
}

// ── readCoreFiles ──────────────────────────────────────────────────────────

function readCoreFiles(dataRoot: string, realm: Realm): MemoryRecord[] {
  const paths = listMemoryFiles(dataRoot, realm, "core");
  return paths.map((p) => {
    const text = readFileSync(p, "utf8");
    const id = p.split("/").pop()!.replace(/\.md$/, "");
    return parseMemory(text, id);
  });
}

// ── retrieveMemory ─────────────────────────────────────────────────────────

export function retrieveMemory(
  dataRoot: string,
  realm: Realm,
  query: string,
  now: string,
  limit = 5,
): RetrieveResult {
  // core = all files in memory/<realm>/core + memory/shared/core
  const core: MemoryRecord[] = [
    ...readCoreFiles(dataRoot, realm),
    ...readCoreFiles(dataRoot, "shared"),
  ];

  // relevant = searchIndex results re-ranked by compositeScore, top limit
  // Guard: return empty if no index yet (fresh dataRoot with no memories written)
  if (!existsSync(indexPath(dataRoot))) return { core, relevant: [] };
  const hits = searchIndex(dataRoot, realm, query, limit * 2);
  const ranked = hits
    .map((h) => ({ hit: h, score: compositeScore(h, now) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ hit }) => hit);

  return { core, relevant: ranked };
}
