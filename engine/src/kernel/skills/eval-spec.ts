import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalCase, EvalTier } from "../eval/types.js";
import { parseSkill } from "./skill.js";

export interface SkillEvalSpec {
  id: string;
  capability: string;          // e.g. "skill:standup-brief"
  dimension: "capability";
  tier: EvalTier;
  description: string;
  assert: { bodyContains?: string[]; descriptionContains?: string[] };
}

export function parseEvalSpec(json: string): SkillEvalSpec {
  const s = JSON.parse(json) as SkillEvalSpec;
  if (!s.id || !s.capability || s.dimension !== "capability" || !s.assert || typeof s.assert !== "object" || Array.isArray(s.assert)) {
    throw new Error("invalid skill eval-case spec");
  }
  const hasBody = Array.isArray(s.assert.bodyContains) && s.assert.bodyContains.length > 0;
  const hasDesc = Array.isArray(s.assert.descriptionContains) && s.assert.descriptionContains.length > 0;
  if (!hasBody && !hasDesc) {
    throw new Error("skill eval-case spec must declare at least one non-empty assertion (bodyContains/descriptionContains)");
  }
  return s;
}

// Deterministic contract check against the SKILL.md at skillDir. No model call.
export function specToEvalCase(spec: SkillEvalSpec, skillDir: string): EvalCase {
  return {
    id: spec.id, dimension: "capability", tier: spec.tier, capability: spec.capability,
    description: spec.description,
    run: async () => {
      let rec;
      try { rec = parseSkill(readFileSync(join(skillDir, "SKILL.md"), "utf8")); }
      catch (e) { return { score: 0, pass: false, detail: `skill did not parse: ${(e as Error).message}` }; }
      for (const needle of spec.assert.bodyContains ?? []) {
        if (!rec.body.includes(needle)) return { score: 0, pass: false, detail: `body missing "${needle}"` };
      }
      for (const needle of spec.assert.descriptionContains ?? []) {
        if (!rec.description.includes(needle)) return { score: 0, pass: false, detail: `description missing "${needle}"` };
      }
      return { score: 1, pass: true, detail: "skill meets declared contract" };
    },
  };
}

export function loadSkillEvalCases(skillDir: string): EvalCase[] {
  const spec = parseEvalSpec(readFileSync(join(skillDir, "eval-case.json"), "utf8"));
  return [specToEvalCase(spec, skillDir)];
}
