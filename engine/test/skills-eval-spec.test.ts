import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEvalSpec, specToEvalCase, loadSkillEvalCases } from "../src/kernel/skills/eval-spec.js";
import { serializeSkill } from "../src/kernel/skills/skill.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";

const ctx = { llm: new FakeAdapter("x"), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now: "2026-06-23T10:00:00Z" };

function seedSkill(dir: string, body: string): string {
  const sd = join(dir, "s");
  mkdirSync(sd, { recursive: true });
  writeFileSync(join(sd, "SKILL.md"), serializeSkill({ name: "s", description: "demo skill", realm: "business", tier: "durable", body }));
  return sd;
}

describe("BC2 declarative eval-case interpreter", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-evalspec-")); });

  it("parses a valid spec and rejects an invalid one", () => {
    const good = parseEvalSpec(JSON.stringify({ id: "skill:s:c", capability: "skill:s", dimension: "capability", tier: "deterministic", description: "d", assert: { bodyContains: ["X"] } }));
    expect(good.capability).toBe("skill:s");
    expect(() => parseEvalSpec(JSON.stringify({ id: "x", dimension: "persona" }))).toThrow();
    expect(() => parseEvalSpec(JSON.stringify({ id: "x", capability: "y", dimension: "capability", assert: [] }))).toThrow();
    expect(() => parseEvalSpec(JSON.stringify({ id: "x", capability: "y", dimension: "capability", assert: {} }))).toThrow();
  });

  it("passes when the skill meets its declared contract", async () => {
    const sd = seedSkill(dir, "This skill does X and Y.");
    const spec = { id: "skill:s:c", capability: "skill:s", dimension: "capability" as const, tier: "deterministic" as const, description: "d", assert: { bodyContains: ["X and Y"] } };
    const [c] = [specToEvalCase(spec, sd)];
    const r = await c.run(ctx);
    expect(r.pass).toBe(true);
    expect(c.capability).toBe("skill:s");
  });

  it("fails when a required marker is missing", async () => {
    const sd = seedSkill(dir, "This skill does only X.");
    const spec = { id: "skill:s:c", capability: "skill:s", dimension: "capability" as const, tier: "deterministic" as const, description: "d", assert: { bodyContains: ["Z"] } };
    const r = await specToEvalCase(spec, sd).run(ctx);
    expect(r.pass).toBe(false);
  });

  it("loadSkillEvalCases reads eval-case.json from the skill dir", async () => {
    const sd = seedSkill(dir, "does X");
    writeFileSync(join(sd, "eval-case.json"), JSON.stringify({ id: "skill:s:c", capability: "skill:s", dimension: "capability", tier: "deterministic", description: "d", assert: { bodyContains: ["X"] } }));
    const cases = loadSkillEvalCases(sd);
    expect(cases).toHaveLength(1);
    expect((await cases[0].run(ctx)).pass).toBe(true);
  });
});
