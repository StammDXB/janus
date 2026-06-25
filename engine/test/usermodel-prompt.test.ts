// engine/test/usermodel-prompt.test.ts
// TDD for Task 2: UserModel injection into the system prompt
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";
import { addEntry, writeUserModel, userModelPath } from "../src/kernel/usermodel/model.js";
import { writeGoals } from "../src/kernel/goals/goals.js";
import { writeSkill } from "../src/kernel/skills/skill.js";

const NOW = "2026-06-25T10:00:00Z";
const USER_MODEL_HEADER = "## What I know about you (my model — use it to anticipate, not to assume)";

function tmpRoot(): string {
  return mkdtempSync(join(tmpdir(), "janus-um-prompt-"));
}

describe("usermodel injection into system prompt", () => {
  let dir: string;

  beforeEach(() => {
    dir = tmpRoot();
    initData(dir);
  });

  // ── Test 1: UserModel present → section injected with correct format ─────
  it("injects the user-model section with correct header, plural sub-headers, conf formatting, and hits/misses for predictions", () => {
    // Seed entries across multiple sections
    addEntry(dir, "business", { section: "pattern", text: "reviews drafts late at night", confidence: 0.8, provenance: "observed" }, NOW);
    addEntry(dir, "business", { section: "standard", text: "always cite sources", confidence: 0.9, provenance: "stated" }, NOW);
    addEntry(dir, "business", { section: "in-flight", text: "nara reopening campaign", confidence: 0.5, provenance: "observed" }, NOW);
    addEntry(dir, "business", { section: "prediction", text: "when Mondays → needs standup brief", confidence: 0.6, provenance: "observed" }, NOW);

    // Seed a durable skill so "## Available skills" section exists for ordering assertion
    writeSkill(dir, { name: "test-skill", description: "a test skill", realm: "business", tier: "durable", body: "..." });

    // Seed a goal so "## Your goals" section exists for ordering assertion
    writeGoals(dir, "business", [{ domain: "professional", statement: "Win 3 retainers by Q3", createdAt: NOW }], NOW);

    const prompt = buildSystemPrompt(dir, "business", "query text", NOW);

    // Header present
    expect(prompt).toContain(USER_MODEL_HEADER);

    // Plural sub-headers (in-flight stays singular per spec)
    expect(prompt).toContain("### patterns");
    expect(prompt).toContain("### standards");
    expect(prompt).toContain("### in-flight");
    expect(prompt).toContain("### predictions");

    // Entry text present
    expect(prompt).toContain("reviews drafts late at night");
    expect(prompt).toContain("always cite sources");
    expect(prompt).toContain("nara reopening campaign");
    expect(prompt).toContain("when Mondays → needs standup brief");

    // conf formatting: 2-decimal with two spaces before "(conf "
    expect(prompt).toContain("  (conf 0.80)");
    expect(prompt).toContain("  (conf 0.90)");
    expect(prompt).toContain("  (conf 0.50)");
    // prediction includes hits/misses after conf
    expect(prompt).toContain("  (conf 0.60, 0/0)");

    // ── ORDERING: user-model AFTER goals and BEFORE available skills ──────
    const goalIdx = prompt.indexOf("## Your goals");
    const modelIdx = prompt.indexOf(USER_MODEL_HEADER);
    const skillsIdx = prompt.indexOf("## Available skills");

    expect(goalIdx).toBeGreaterThanOrEqual(0);
    expect(modelIdx).toBeGreaterThanOrEqual(0);
    expect(skillsIdx).toBeGreaterThanOrEqual(0);

    expect(modelIdx).toBeGreaterThan(goalIdx);
    expect(skillsIdx).toBeGreaterThan(modelIdx);
  });

  // ── Test 2: Empty UserModel → section NOT injected ───────────────────────
  it("does NOT inject the user-model section when the model is empty", () => {
    // initData seeds empty USER-MODEL.md — no entries
    const prompt = buildSystemPrompt(dir, "business", "hello", NOW);
    expect(prompt).not.toContain(USER_MODEL_HEADER);
  });

  // ── Test 3: Absent file → no injection (genuine ENOENT path) ────────────
  it("does NOT inject the user-model section when USER-MODEL.md is absent (ENOENT path)", () => {
    // Delete the init-seeded file so readUserModel hits the ENOENT branch
    unlinkSync(userModelPath(dir, "business"));
    const prompt = buildSystemPrompt(dir, "business", "hello", NOW);
    expect(prompt).not.toContain(USER_MODEL_HEADER);
  });


  // ── Test 4: Partial sections — only non-empty sections appear ────────────
  it("only renders sections that have entries", () => {
    // Only pattern and prediction — no standard or in-flight
    addEntry(dir, "business", { section: "pattern", text: "early morning focus", confidence: 0.75, provenance: "observed" }, NOW);
    addEntry(dir, "business", { section: "prediction", text: "prefers bullet summaries", confidence: 0.55, provenance: "observed" }, NOW);

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    expect(prompt).toContain(USER_MODEL_HEADER);
    expect(prompt).toContain("### patterns");
    expect(prompt).toContain("### predictions");
    expect(prompt).not.toContain("### standards");
    expect(prompt).not.toContain("### in-flight");
  });

  // ── Test 5: Section ordering is fixed (pattern, standard, in-flight, prediction) ──
  it("renders sections in fixed order: pattern → standard → in-flight → prediction", () => {
    // Add in reverse order to confirm rendering order is fixed
    addEntry(dir, "business", { section: "prediction", text: "last section", confidence: 0.6, provenance: "observed" }, NOW);
    addEntry(dir, "business", { section: "standard", text: "mid section", confidence: 0.7, provenance: "stated" }, NOW);
    addEntry(dir, "business", { section: "pattern", text: "first section", confidence: 0.8, provenance: "observed" }, NOW);

    const prompt = buildSystemPrompt(dir, "business", "hi", NOW);

    const patternIdx = prompt.indexOf("### patterns");
    const standardIdx = prompt.indexOf("### standards");
    const predictionIdx = prompt.indexOf("### predictions");

    expect(patternIdx).toBeLessThan(standardIdx);
    expect(standardIdx).toBeLessThan(predictionIdx);
  });
});
