import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Realm, assertNoCrossRealm } from "../realm.js";

// ── Types ──────────────────────────────────────────────────────────────────

export type MemoryTier = "core" | "recall" | "archival";
export type Provenance = "user" | "agent";
export type MemoryType = "episodic" | "semantic" | "procedural";

export interface MemoryRecord {
  id: string;
  created: string;
  tier: MemoryTier;
  mtype: MemoryType;
  realm: Realm;
  importance: number;
  provenance: Provenance;
  tags: string[];
  body: string;
}

// ── Frontmatter helpers ────────────────────────────────────────────────────

const REQUIRED_FIELDS = ["id", "created", "tier", "mtype", "realm", "importance", "provenance", "tags"] as const;

export function serializeMemory(rec: MemoryRecord): string {
  const lines = [
    "---",
    `id: ${rec.id}`,
    `created: ${rec.created}`,
    `tier: ${rec.tier}`,
    `mtype: ${rec.mtype}`,
    `realm: ${rec.realm}`,
    `importance: ${rec.importance}`,
    `provenance: ${rec.provenance}`,
    `tags: ${JSON.stringify(rec.tags)}`,
    "---",
    rec.body,
  ];
  return lines.join("\n");
}

export function parseMemory(text: string, id: string): MemoryRecord {
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("memory record missing frontmatter delimiters");

  const frontmatter = match[1];
  const body = match[2];

  const fields: Record<string, string> = {};
  for (const line of frontmatter.split("\n")) {
    const colonIdx = line.indexOf(": ");
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    const value = line.slice(colonIdx + 2).trim();
    fields[key] = value;
  }

  for (const k of REQUIRED_FIELDS) {
    if (!(k in fields)) throw new Error(`memory record missing field: ${k}`);
  }

  const tier = fields["tier"] as MemoryTier;
  if (!["core", "recall", "archival"].includes(tier)) {
    throw new Error(`memory record invalid tier: ${tier}`);
  }

  const mtype = fields["mtype"] as MemoryType;
  if (!["episodic", "semantic", "procedural"].includes(mtype)) {
    throw new Error(`memory record invalid mtype: ${mtype}`);
  }

  const provenance = fields["provenance"] as Provenance;
  if (!["user", "agent"].includes(provenance)) {
    throw new Error(`memory record invalid provenance: ${provenance}`);
  }

  let tags: string[];
  try {
    tags = JSON.parse(fields["tags"]);
  } catch {
    throw new Error(`memory record invalid tags: ${fields["tags"]}`);
  }

  return {
    id,
    created: fields["created"],
    tier,
    mtype,
    realm: fields["realm"] as Realm,
    importance: Number(fields["importance"]),
    provenance,
    tags,
    body,
  };
}

// ── Path helpers ───────────────────────────────────────────────────────────

export function memoryDir(dataRoot: string, realm: Realm, tier: MemoryTier): string {
  return join(dataRoot, "memory", realm, tier);
}

// ── File I/O ───────────────────────────────────────────────────────────────

export function writeMemoryFile(dataRoot: string, rec: MemoryRecord): string {
  const dir = memoryDir(dataRoot, rec.realm, rec.tier);
  assertNoCrossRealm(dir, rec.realm, dataRoot);
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, `${rec.id}.md`);
  writeFileSync(filePath, serializeMemory(rec), "utf8");
  return filePath;
}

export function listMemoryFiles(dataRoot: string, realm: Realm, tier: MemoryTier): string[] {
  const dir = memoryDir(dataRoot, realm, tier);
  try {
    return readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .map((f) => join(dir, f));
  } catch {
    return [];
  }
}

// ── ID helpers ─────────────────────────────────────────────────────────────

export function makeId(created: string, slug: string): string {
  const datePart = created.slice(0, 10); // YYYY-MM-DD
  return `${datePart}-${slug}`;
}
