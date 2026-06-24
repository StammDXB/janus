// engine/test/goals.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeGoals, readGoals, addGoal, type Goal } from "../src/kernel/goals/goals.js";

const NOW = "2026-06-24T10:00:00Z";

const PROFESSIONAL_GOAL: Goal = { domain: "professional", statement: "Win 3 retainer clients by Q3", createdAt: NOW };
const ECONOMICAL_GOAL: Goal = { domain: "economical", statement: "Reduce burn to $5k/month", createdAt: NOW };

describe("goals read/write", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-goals-")); initData(dir); });

  it("writeGoals then readGoals round-trips both goals (domain+statement)", () => {
    writeGoals(dir, "business", [PROFESSIONAL_GOAL, ECONOMICAL_GOAL], NOW);
    const goals = readGoals(dir, "business");
    expect(goals).toHaveLength(2);
    const professional = goals.find((g) => g.domain === "professional");
    const economical = goals.find((g) => g.domain === "economical");
    expect(professional?.statement).toBe("Win 3 retainer clients by Q3");
    expect(economical?.statement).toBe("Reduce burn to $5k/month");
  });

  it("writeGoals throws /secret/ when a statement contains a secret token", () => {
    const secretGoal: Goal = { domain: "professional", statement: "use sk-ABCD0123456789xyz", createdAt: NOW };
    expect(() => writeGoals(dir, "business", [secretGoal], NOW)).toThrow(/secret/);
  });

  it("readGoals on a realm with no GOALS.md returns []", () => {
    const goals = readGoals(dir, "personal");
    expect(goals).toEqual([]);
  });

  it("addGoal appends — length grows and new goal is present in result", () => {
    writeGoals(dir, "business", [PROFESSIONAL_GOAL], NOW);
    const result = addGoal(dir, "business", "economical", "Save 20% of income", NOW);
    expect(result).toHaveLength(2);
    expect(result.some((g) => g.domain === "economical" && g.statement === "Save 20% of income")).toBe(true);
  });

  it("addGoal with invalid domain throws /invalid goal domain/", () => {
    expect(() => addGoal(dir, "business", "nonsense" as any, "some statement", NOW)).toThrow(/invalid goal domain/);
  });

  it("addGoal throws /secret/ when statement contains a secret token", () => {
    expect(() => addGoal(dir, "business", "professional", "token: sk-ABCD0123456789xyz", NOW)).toThrow(/secret/);
  });

  it("realm wall holds — writeGoals to business, readGoals(personal) returns []", () => {
    writeGoals(dir, "business", [PROFESSIONAL_GOAL, ECONOMICAL_GOAL], NOW);
    const personalGoals = readGoals(dir, "personal");
    expect(personalGoals).toEqual([]);
  });

  it("unknown heading dropped, valid kept — hand-edited GOALS.md with mixed valid/invalid domains", () => {
    const foundationDir = join(dir, "foundation", "business");
    mkdirSync(foundationDir, { recursive: true });
    const goalsPath = join(foundationDir, "GOALS.md");
    const content = [
      "---",
      `realm: business`,
      `created: ${NOW}`,
      "provenance: operator-stated",
      "kind: goals",
      "---",
      "# business — goals",
      "",
      "## not-a-real-domain",
      "- dropped goal",
      "",
      "## professional",
      "- kept goal",
      "",
    ].join("\n");
    writeFileSync(goalsPath, content, "utf8");
    const goals = readGoals(dir, "business");
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ domain: "professional", statement: "kept goal" });
  });

  it("garbled/no-frontmatter → [] — hand-edited GOALS.md with plain prose and stray bullet", () => {
    const foundationDir = join(dir, "foundation", "business");
    mkdirSync(foundationDir, { recursive: true });
    const goalsPath = join(foundationDir, "GOALS.md");
    const content = [
      "Some random prose here",
      "- stray bullet without frontmatter",
      "More text",
    ].join("\n");
    writeFileSync(goalsPath, content, "utf8");
    const goals = readGoals(dir, "business");
    expect(goals).toEqual([]);
  });
});
