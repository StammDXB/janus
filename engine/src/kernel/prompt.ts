import type { Realm } from "./realm.js";
import { realmPaths, assertNoCrossRealm } from "./realm.js";
import { loadConstitution } from "../config/load-constitution.js";
import { retrieveMemory } from "./memory/retrieve.js";
import { listSkills, readSkill } from "./skills/skill.js";
import { readFoundation } from "./onboarding/profile.js";
import { readGoals, type GoalDomain } from "./goals/goals.js";
import { V1_TOOLS } from "./tools/handlers.js";
import { renderToolCatalog } from "./tools/registry.js";

// ── buildSystemPrompt ──────────────────────────────────────────────────────
//
// Assembles the full system prompt for a single turn: constitution + values +
// identity + realm context + relevant memory retrieved for queryText.
//
// `now` must be provided by the caller; library code never calls new Date().

export function buildSystemPrompt(
  dataRoot: string,
  realm: Realm,
  queryText: string,
  now: string,
): string {
  const c = loadConstitution(dataRoot);
  const paths = realmPaths(dataRoot, realm);

  assertNoCrossRealm(paths.foundation, realm, dataRoot);

  const foundationEntries = readFoundation(dataRoot, realm);

  const mem = retrieveMemory(dataRoot, realm, queryText, now);
  const memorySection = [
    ...mem.core.map((r) => r.body),
    ...mem.relevant.map((h) => h.body),
  ];

  const parts = [
    c.identity,
    "## Constitution (binding)", c.constitution,
    ...(c.operatingRules ? ["## Operating rules", c.operatingRules] : []),
    "## Values", c.values,
    `## Active realm: ${realm}`,
  ];

  // Filter out GOALS.md — goals get their own dedicated section below
  const profileEntries = foundationEntries.filter((f) => f.name !== "GOALS.md");
  if (profileEntries.length > 0) {
    parts.push(
      "## Your profile (foundation)",
      profileEntries.map((f) => `### ${f.name}\n${f.content}`).join("\n\n"),
    );
  }

  const goals = readGoals(dataRoot, realm);
  if (goals.length > 0) {
    // Group by domain preserving insertion order
    const byDomain = new Map<GoalDomain, string[]>();
    for (const g of goals) {
      const existing = byDomain.get(g.domain) ?? [];
      byDomain.set(g.domain, [...existing, g.statement]);
    }
    const goalLines: string[] = [];
    for (const [domain, statements] of byDomain) {
      goalLines.push(`### ${domain}`, ...statements.map((s) => `- ${s}`));
    }
    parts.push(
      "## Your goals (work toward these, across life domains)",
      goalLines.join("\n"),
    );
  }

  const durableSkills = listSkills(dataRoot, realm, "durable").flatMap((slug) => {
    try {
      const s = readSkill(dataRoot, realm, "durable", slug);
      return [`- ${s.name}: ${s.description}`];
    } catch { return []; }
  });
  if (durableSkills.length > 0) {
    parts.push("## Available skills", durableSkills.join("\n"));
  }

  if (memorySection.length > 0) {
    parts.push("## Relevant memory", memorySection.join("\n"));
  }

  parts.push(renderToolCatalog(V1_TOOLS));
  parts.push("You can ACT using these tools — request one with the protocol above when it helps.");

  return parts.join("\n\n");
}
