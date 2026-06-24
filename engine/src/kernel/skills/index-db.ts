import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Realm } from "../realm.js";
import { type SkillTier, parseSkill, skillFile, listSkills } from "./skill.js";

export interface SkillHit {
  name: string; realm: Realm; tier: SkillTier; description: string; path: string; bm25: number;
}

const REALMS: Realm[] = ["business", "personal"];
const TIERS: SkillTier[] = ["durable", "ephemeral"];

const CREATE_TABLE_SQL = `
  CREATE VIRTUAL TABLE skills USING fts5(
    name UNINDEXED, realm UNINDEXED, tier UNINDEXED, path UNINDEXED, description, body
  )
`.trim();
const INSERT_SQL = "INSERT INTO skills(name, realm, tier, path, description, body) VALUES (?, ?, ?, ?, ?, ?)";
const SEARCH_SQL = "SELECT *, bm25(skills) AS bm25 FROM skills WHERE realm = ? AND skills MATCH ? ORDER BY bm25 LIMIT ?";

export function skillsIndexPath(dataRoot: string): string {
  return join(dataRoot, ".index", "skills.db");
}

// Mirrors memory/index-db sanitizeQuery: wrap terms as literals, OR-join.
function sanitizeQuery(query: string): string {
  const terms = query.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (terms.length === 0) return '""';
  return terms.map((t) => `"${t}"`).join(" OR ");
}

export function reindexSkills(dataRoot: string): { indexed: number } {
  const dbPath = skillsIndexPath(dataRoot);
  mkdirSync(join(dataRoot, ".index"), { recursive: true });
  if (existsSync(dbPath)) rmSync(dbPath);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(CREATE_TABLE_SQL);
    const insert = db.prepare(INSERT_SQL);
    let indexed = 0;
    for (const realm of REALMS) {
      for (const tier of TIERS) {
        for (const slug of listSkills(dataRoot, realm, tier)) {
          const path = skillFile(dataRoot, realm, tier, slug);
          const rec = parseSkill(readFileSync(path, "utf8"));
          insert.run(rec.name, rec.realm, rec.tier, path, rec.description, rec.body);
          indexed++;
        }
      }
    }
    return { indexed };
  } finally { db.close(); }
}

export function searchSkills(dataRoot: string, realm: Realm, query: string, limit: number): SkillHit[] {
  const dbPath = skillsIndexPath(dataRoot);
  if (!existsSync(dbPath)) return [];
  const db = new DatabaseSync(dbPath);
  try {
    const rows = db.prepare(SEARCH_SQL).all(realm, sanitizeQuery(query), limit) as Record<string, unknown>[];
    return rows.map((row) => ({
      name: row["name"] as string,
      realm: row["realm"] as Realm,
      tier: row["tier"] as SkillTier,
      description: row["description"] as string,
      path: row["path"] as string,
      bm25: row["bm25"] as number,
    }));
  } finally { db.close(); }
}
