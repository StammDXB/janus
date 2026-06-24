// engine/test/prompt-goals.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";
import { writeGoals, addGoal, type Goal } from "../src/kernel/goals/goals.js";

const NOW = "2026-06-24T10:00:00Z";

describe("goals section in system prompt", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-prompt-goals-"));
    initData(dir);
  });

  it("when goals exist: prompt contains goal statements under '## Your goals' heading", () => {
    const goals: Goal[] = [
      { domain: "professional", statement: "Win 3 retainer clients by Q3", createdAt: NOW },
    ];
    writeGoals(dir, "business", goals, NOW);

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    expect(prompt).toContain("## Your goals");
    expect(prompt).toContain("Win 3 retainer clients by Q3");
  });

  it("de-dup: goal statement appears EXACTLY ONCE in the prompt (not doubled from foundation)", () => {
    const goals: Goal[] = [
      { domain: "professional", statement: "UniqueGoalStatement42", createdAt: NOW },
    ];
    writeGoals(dir, "business", goals, NOW);

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    // Count occurrences of the unique statement
    const occurrences = prompt.split("UniqueGoalStatement42").length - 1;
    expect(occurrences).toBe(1);
  });

  it("no goals: prompt does NOT contain '## Your goals' heading", () => {
    // No writeGoals call — realm is empty
    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    expect(prompt).not.toContain("## Your goals");
  });

  it("domain grouping: two domains produce both '### <domain>' headings", () => {
    addGoal(dir, "business", "professional", "Land a keynote slot", NOW);
    addGoal(dir, "business", "economical", "Reduce burn to $5k/month", NOW);

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    expect(prompt).toContain("### professional");
    expect(prompt).toContain("### economical");
    expect(prompt).toContain("Land a keynote slot");
    expect(prompt).toContain("Reduce burn to $5k/month");
  });
});
