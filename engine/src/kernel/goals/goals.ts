import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { type Realm, realmPaths, assertNoCrossRealm } from "../realm.js";
import { containsSecret } from "../memory/gate.js";

// ── Types ──────────────────────────────────────────────────────────────────

export type GoalDomain = "economical" | "emotional" | "professional" | "personal-projects" | "social";

export const GOAL_DOMAINS: GoalDomain[] = [
  "economical",
  "emotional",
  "professional",
  "personal-projects",
  "social",
];

export interface Goal {
  domain: GoalDomain;
  statement: string;
  createdAt: string;
}

// ── Helpers ────────────────────────────────────────────────────────────────

const GOALS_FILE = "GOALS.md";

function goalsPath(dataRoot: string, realm: Realm): string {
  return join(realmPaths(dataRoot, realm).foundation, GOALS_FILE);
}

function renderGoalsMd(realm: Realm, goals: Goal[], now: string): string {
  // Group goals by domain preserving insertion order
  const byDomain = new Map<GoalDomain, string[]>();
  for (const g of goals) {
    const existing = byDomain.get(g.domain) ?? [];
    byDomain.set(g.domain, [...existing, g.statement]);
  }

  const sections: string[] = [];
  for (const [domain, statements] of byDomain) {
    sections.push(`## ${domain}`, ...statements.map((s) => `- ${s}`), "");
  }

  return [
    "---",
    `realm: ${realm}`,
    `created: ${now}`,
    "provenance: operator-stated",
    "kind: goals",
    "---",
    `# ${realm} — goals`,
    "",
    ...sections,
  ].join("\n");
}

function parseGoalsMd(content: string): Goal[] {
  const lines = content.split("\n");

  // Extract `created` from frontmatter
  let createdAt = "";
  let inFrontmatter = false;
  let fmDashCount = 0;
  let frontmatterDone = false;
  for (const line of lines) {
    if (line.trim() === "---") {
      fmDashCount++;
      inFrontmatter = fmDashCount === 1;
      if (fmDashCount === 2) { frontmatterDone = true; inFrontmatter = false; break; }
      continue;
    }
    if (inFrontmatter) {
      const match = line.match(/^created:\s*(.+)$/);
      if (match) createdAt = match[1].trim();
    }
  }

  if (!frontmatterDone) return [];

  // Walk body lines collecting domain headings and bullet statements
  let currentDomain: GoalDomain | null = null;
  const goals: Goal[] = [];
  let pastFrontmatter = false;
  let dashCount = 0;

  for (const line of lines) {
    if (line.trim() === "---") {
      dashCount++;
      if (dashCount >= 2) pastFrontmatter = true;
      continue;
    }
    if (!pastFrontmatter) continue;

    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      const candidate = headingMatch[1].trim() as GoalDomain;
      currentDomain = (GOAL_DOMAINS as string[]).includes(candidate) ? candidate : null;
      continue;
    }

    const bulletMatch = line.match(/^-\s+(.+)$/);
    if (bulletMatch && currentDomain !== null) {
      goals.push({ domain: currentDomain, statement: bulletMatch[1].trim(), createdAt });
    }
  }

  return goals;
}

// ── Public API ─────────────────────────────────────────────────────────────

export function writeGoals(dataRoot: string, realm: Realm, goals: Goal[], now: string): string {
  for (const g of goals) {
    if (containsSecret(g.statement)) {
      throw new Error("secret detected in goal statement — secrets belong in Keychain, not files");
    }
  }

  const dir = realmPaths(dataRoot, realm).foundation;
  assertNoCrossRealm(dir, realm, dataRoot);
  mkdirSync(dir, { recursive: true });
  const p = join(dir, GOALS_FILE);
  writeFileSync(p, renderGoalsMd(realm, goals, now), "utf8");
  return p;
}

export function readGoals(dataRoot: string, realm: Realm): Goal[] {
  const p = goalsPath(dataRoot, realm);
  if (!existsSync(p)) return [];
  try {
    const content = readFileSync(p, "utf8");
    return parseGoalsMd(content);
  } catch {
    return [];
  }
}

export function addGoal(
  dataRoot: string,
  realm: Realm,
  domain: GoalDomain,
  statement: string,
  now: string,
): Goal[] {
  if (!(GOAL_DOMAINS as string[]).includes(domain)) {
    throw new Error(`invalid goal domain: ${domain}`);
  }
  if (containsSecret(statement)) {
    throw new Error("secret detected in goal statement — secrets belong in Keychain, not files");
  }

  const existing = readGoals(dataRoot, realm);
  const newGoal: Goal = { domain, statement, createdAt: now };
  const updated = [...existing, newGoal];
  writeGoals(dataRoot, realm, updated, now);
  return updated;
}
