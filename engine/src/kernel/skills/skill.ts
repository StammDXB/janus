// engine/src/kernel/skills/skill.ts
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Realm, assertNoCrossRealm } from "../realm.js";

export type SkillTier = "ephemeral" | "durable";

export interface SkillRecord {
  name: string;        // slug
  description: string; // one line — used for FTS5 discovery
  realm: Realm;
  tier: SkillTier;
  body: string;        // the skill instructions (markdown)
}

const REQUIRED = ["name", "description", "realm", "tier"] as const;

export function serializeSkill(rec: SkillRecord): string {
  return [
    "---",
    `name: ${rec.name}`,
    `description: ${rec.description}`,
    `realm: ${rec.realm}`,
    `tier: ${rec.tier}`,
    "---",
    rec.body,
  ].join("\n");
}

export function parseSkill(text: string): SkillRecord {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error("SKILL.md missing frontmatter delimiters");
  const fields: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(": ");
    if (i === -1) continue;
    fields[line.slice(0, i).trim()] = line.slice(i + 2).trim();
  }
  for (const k of REQUIRED) if (!(k in fields)) throw new Error(`SKILL.md missing field: ${k}`);
  const tier = fields["tier"] as SkillTier;
  if (!["ephemeral", "durable"].includes(tier)) throw new Error(`SKILL.md invalid tier: ${tier}`);
  const realm = fields["realm"];
  if (!["business", "personal"].includes(realm)) throw new Error(`SKILL.md invalid realm: ${realm} (must be business or personal)`);
  return {
    name: fields["name"], description: fields["description"],
    realm: realm as Realm, tier, body: m[2],
  };
}

// Durable = git-tracked lineage; ephemeral = gitignored + disposable.
export function skillDir(dataRoot: string, realm: Realm, tier: SkillTier, slug: string): string {
  const base = tier === "durable"
    ? join(dataRoot, "skills", realm)
    : join(dataRoot, "scratch", "skills", realm);
  return join(base, slug);
}

export function skillFile(dataRoot: string, realm: Realm, tier: SkillTier, slug: string): string {
  return join(skillDir(dataRoot, realm, tier, slug), "SKILL.md");
}

export function writeSkill(dataRoot: string, rec: SkillRecord): string {
  const dir = skillDir(dataRoot, rec.realm, rec.tier, rec.name);
  assertNoCrossRealm(dir, rec.realm, dataRoot); // realm wall on the skills path
  mkdirSync(dir, { recursive: true });
  const p = skillFile(dataRoot, rec.realm, rec.tier, rec.name);
  writeFileSync(p, serializeSkill(rec), "utf8");
  return p;
}

export function readSkill(dataRoot: string, realm: Realm, tier: SkillTier, slug: string): SkillRecord {
  return parseSkill(readFileSync(skillFile(dataRoot, realm, tier, slug), "utf8"));
}

export function listSkills(dataRoot: string, realm: Realm, tier: SkillTier): string[] {
  const base = tier === "durable"
    ? join(dataRoot, "skills", realm)
    : join(dataRoot, "scratch", "skills", realm);
  try {
    return readdirSync(base, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch { return []; }
}
