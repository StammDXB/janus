import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Realm } from "../realm.js";
import { type MemoryTier, type MemoryType, listMemoryFiles, parseMemory } from "./record.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface SearchHit {
  id: string;
  realm: Realm;
  tier: MemoryTier;
  mtype: MemoryType;
  importance: number;
  created: string;
  body: string;
  path: string;
  tags: string[];
  bm25: number;
}

// ── Constants ──────────────────────────────────────────────────────────────

const REALMS: Realm[] = ["business", "personal", "shared"];
const TIERS: MemoryTier[] = ["core", "recall", "archival"];

const CREATE_TABLE_SQL = `
  CREATE VIRTUAL TABLE mem USING fts5(
    id UNINDEXED,
    realm UNINDEXED,
    tier UNINDEXED,
    mtype UNINDEXED,
    importance UNINDEXED,
    created UNINDEXED,
    body,
    tags,
    path UNINDEXED
  )
`.trim();

const INSERT_SQL =
  "INSERT INTO mem(id, realm, tier, mtype, importance, created, body, tags, path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";

const SEARCH_SQL =
  "SELECT *, bm25(mem) AS bm25 FROM mem WHERE (realm = ? OR realm = 'shared') AND mem MATCH ? ORDER BY bm25 LIMIT ?";

// ── Path helpers ───────────────────────────────────────────────────────────

export function indexPath(dataRoot: string): string {
  return join(dataRoot, ".index", "memory.db");
}

// ── Query sanitization ─────────────────────────────────────────────────────

function sanitizeQuery(query: string): string {
  const terms = query.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (terms.length === 0) return '""';
  // Wrap each term in double quotes so FTS5 treats them as literals (not operators).
  // Join with OR so any matching term scores a hit.
  return terms.map((t) => `"${t}"`).join(" OR ");
}

// ── reindexMemory ──────────────────────────────────────────────────────────

export function reindexMemory(dataRoot: string): { indexed: number } {
  const dbPath = indexPath(dataRoot);
  const indexDir = join(dataRoot, ".index");

  mkdirSync(indexDir, { recursive: true });

  if (existsSync(dbPath)) {
    rmSync(dbPath);
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(CREATE_TABLE_SQL);
    const insert = db.prepare(INSERT_SQL);

    let indexed = 0;
    for (const realm of REALMS) {
      for (const tier of TIERS) {
        const files = listMemoryFiles(dataRoot, realm, tier);
        for (const filePath of files) {
          const id = filePath.split("/").pop()!.replace(/\.md$/, "");
          const text = readFileSync(filePath, "utf8");
          const rec = parseMemory(text, id);
          if (rec.realm !== realm) {
            console.warn(
              `reindexMemory: skipping misplaced file ${filePath} — frontmatter realm "${rec.realm}" does not match directory realm "${realm}"`,
            );
            continue;
          }
          insert.run(rec.id, rec.realm, rec.tier, rec.mtype, String(rec.importance), rec.created, rec.body, JSON.stringify(rec.tags), filePath);
          indexed++;
        }
      }
    }

    return { indexed };
  } finally {
    db.close();
  }
}

// ── searchIndex ────────────────────────────────────────────────────────────

export function searchIndex(
  dataRoot: string,
  realm: Realm,
  query: string,
  limit: number,
): SearchHit[] {
  const dbPath = indexPath(dataRoot);

  if (!existsSync(dbPath)) {
    throw new Error(`Index not found at ${dbPath}. Run reindexMemory first.`);
  }

  const db = new DatabaseSync(dbPath);
  try {
    const sanitized = sanitizeQuery(query);
    const rows = db.prepare(SEARCH_SQL).all(realm, sanitized, limit) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: row["id"] as string,
      realm: row["realm"] as Realm,
      tier: row["tier"] as MemoryTier,
      mtype: row["mtype"] as MemoryType,
      importance: Number(row["importance"]),
      created: row["created"] as string,
      body: row["body"] as string,
      path: row["path"] as string,
      tags: JSON.parse(row["tags"] as string) as string[],
      bm25: row["bm25"] as number,
    }));
  } finally {
    db.close();
  }
}
