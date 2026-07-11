// engine/src/kernel/corpus/index-db.ts
//
// Derived FTS5 corpus index at data/.index/corpus.db — NEVER the memory `mem`
// table. Built from vault configs via walkVault + chunkMarkdown, drop-and-
// rebuild exactly like memory/index-db.ts and skills/index-db.ts. Secret-
// bearing chunks are gated out with containsSecret before they ever touch
// the DB or a model prompt.

import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Realm } from "../realm.js";
import type { VaultConfig } from "./vaults.js";
import { walkVault } from "./walk.js";
import { chunkMarkdown } from "./chunk.js";
import { containsSecret } from "../memory/gate.js";

export interface CorpusHit {
  vault: string;
  realm: Realm;
  relPath: string;
  title: string;
  heading: string;
  tags: string[];
  snippet: string;
  startLine: number;
  bm25: number;
}

export interface IngestResult {
  files: number;
  chunks: number;
  secretsSkipped: number;
  skippedFiles: number;
  ms: number;
}

const CREATE_TABLE_SQL = `
  CREATE VIRTUAL TABLE corpus USING fts5(
    vault UNINDEXED,
    realm UNINDEXED,
    relpath UNINDEXED,
    title,
    heading,
    tags,
    body,
    startline UNINDEXED
  )
`.trim();

const INSERT_SQL =
  "INSERT INTO corpus(vault, realm, relpath, title, heading, tags, body, startline) VALUES (?, ?, ?, ?, ?, ?, ?, ?)";

// body is column index 6 (0-based) in the fts5 table above.
const SEARCH_SQL = `
  SELECT vault, realm, relpath, title, heading, tags, startline,
         bm25(corpus) AS bm25,
         snippet(corpus, 6, '', '', '…', 12) AS snippet
  FROM corpus
  WHERE (realm = ? OR realm = 'shared') AND corpus MATCH ?
  ORDER BY bm25
  LIMIT ?
`.trim();

// Mirrors memory/index-db.ts and skills/index-db.ts sanitizeQuery verbatim —
// consolidation deliberately deferred to Step 2.
function sanitizeQuery(query: string): string {
  const terms = query.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (terms.length === 0) return '""';
  return terms.map((t) => `"${t}"`).join(" OR ");
}

export function corpusIndexPath(dataRoot: string): string {
  return join(dataRoot, ".index", "corpus.db");
}

export function reindexCorpus(dataRoot: string, vaults: VaultConfig[]): IngestResult {
  const start = Date.now();
  const dbPath = corpusIndexPath(dataRoot);
  mkdirSync(join(dataRoot, ".index"), { recursive: true });
  if (existsSync(dbPath)) rmSync(dbPath);

  const db = new DatabaseSync(dbPath);
  try {
    db.exec(CREATE_TABLE_SQL);
    const insert = db.prepare(INSERT_SQL);

    let files = 0;
    let chunks = 0;
    let secretsSkipped = 0;
    let skippedFiles = 0;

    db.exec("BEGIN");
    for (const vault of vaults) {
      for (const walked of walkVault(vault.path, vault.exclude)) {
        files++;
        let text: string;
        try {
          text = readFileSync(walked.absPath, "utf8");
        } catch {
          skippedFiles++;
          continue;
        }
        // Whole-file gate FIRST: a secret inside a single line longer than
        // MAX_CHUNK_CHARS is hard-split on a raw character boundary, bisecting
        // the token so neither per-chunk fragment trips containsSecret. Gating
        // the whole file text closes that boundary-split evasion — no fragment
        // of a secret-bearing file can ever enter corpus.db.
        if (containsSecret(text)) {
          secretsSkipped++;
          continue;
        }
        const meta = { relPath: walked.relPath, vault: vault.name, realm: vault.realm };
        for (const chunk of chunkMarkdown(text, meta)) {
          if (containsSecret(chunk.text)) {
            secretsSkipped++;
            continue;
          }
          insert.run(
            chunk.vault,
            chunk.realm,
            chunk.relPath,
            chunk.title,
            chunk.heading,
            JSON.stringify(chunk.tags),
            chunk.text,
            chunk.startLine,
          );
          chunks++;
        }
      }
    }
    db.exec("COMMIT");

    return { files, chunks, secretsSkipped, skippedFiles, ms: Date.now() - start };
  } finally {
    db.close();
  }
}

export function searchCorpus(dataRoot: string, realm: Realm, query: string, limit: number): CorpusHit[] {
  const dbPath = corpusIndexPath(dataRoot);
  if (!existsSync(dbPath)) return [];

  const db = new DatabaseSync(dbPath);
  try {
    const rows = db.prepare(SEARCH_SQL).all(realm, sanitizeQuery(query), limit) as Record<string, unknown>[];
    return rows.map((row) => ({
      vault: row["vault"] as string,
      realm: row["realm"] as Realm,
      relPath: row["relpath"] as string,
      title: row["title"] as string,
      heading: row["heading"] as string,
      tags: JSON.parse(row["tags"] as string) as string[],
      snippet: row["snippet"] as string,
      startLine: Number(row["startline"]),
      bm25: row["bm25"] as number,
    }));
  } finally {
    db.close();
  }
}
