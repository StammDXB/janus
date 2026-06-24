// engine/test/onboarding-wizard.test.ts
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeScriptedAsker } from "../src/kernel/onboarding/asker.js";
import { readGoals } from "../src/kernel/goals/goals.js";
import { runWizard } from "../src/kernel/onboarding/wizard.js";

const temps: string[] = [];

function mkTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "janus-wizard-"));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true });
  }
});

describe("runWizard", () => {
  it("Test A — full run: profile + 2 goals + apple-reminders integration", async () => {
    const tmp = mkTmp();
    const calledWith: string[] = [];

    const asker = makeScriptedAsker([
      // Step 1: Profile questions
      "CEO",                // role
      "1",                  // communicationStyle choose → "direct & concise"
      "No weekends",        // boundaries
      "Tests pass",         // doneMeans
      "Zero debt",          // wellDoneMeans
      "terse",              // personaStyle
      "2",                  // personaRegister choose → "operator"
      // Step 2: Goal questions (5 domains)
      "Save 10k",           // economical goal
      "",                   // emotional goal (skip)
      "Launch product",     // professional goal
      "",                   // personal-projects goal (skip)
      "",                   // social goal (skip)
      // Step 3: Integrations
      "y",                  // Apple Reminders confirm
      "n",                  // Apple Calendar confirm
    ]);

    const fakeInstaller = async (name: string): Promise<{ ok: boolean }> => {
      calledWith.push(name);
      return { ok: true };
    };

    const outcome = await runWizard({
      dataRoot: tmp,
      realm: "business",
      asker,
      now: "2026-01-01",
      installer: fakeInstaller,
    });

    const { result, goalsAdded, integrations, summary } = outcome;

    // result.userPath exists and contains "CEO"
    expect(result.userPath).toBeTruthy();
    const userContent = readFileSync(result.userPath, "utf8");
    expect(userContent).toContain("CEO");

    // goalsAdded === 2
    expect(goalsAdded).toBe(2);

    // readGoals returns goals for economical and professional
    const goals = readGoals(tmp, "business");
    const domains = goals.map((g) => g.domain);
    expect(domains).toContain("economical");
    expect(domains).toContain("professional");

    // integrations only contains apple-reminders (calendar was "n")
    expect(integrations).toEqual(["apple-reminders"]);

    // installer was called with "apple-reminders" only, not "apple-calendar"
    expect(calledWith).toContain("apple-reminders");
    expect(calledWith).not.toContain("apple-calendar");

    // summary contains expected strings
    expect(summary).toContain("Next steps");
    expect(summary).toContain("janus chat");
  });

  it("Test B — skip all goals and integrations", async () => {
    const tmp = mkTmp();

    const asker = makeScriptedAsker([
      // Step 1: Profile questions
      "Engineer",           // role
      "direct & concise",   // communicationStyle choose (exact string)
      "none",               // boundaries
      "ships",              // doneMeans
      "clean",              // wellDoneMeans
      "minimal",            // personaStyle
      "advisor",            // personaRegister choose (exact string)
      // Step 2: Goal questions (5 domains — all skipped)
      "",                   // economical goal
      "",                   // emotional goal
      "",                   // professional goal
      "",                   // personal-projects goal
      "",                   // social goal
      // Step 3: Integrations
      "n",                  // Apple Reminders confirm
      "n",                  // Apple Calendar confirm
    ]);

    const outcome = await runWizard({
      dataRoot: tmp,
      realm: "business",
      asker,
      now: "2026-01-01",
    });

    expect(outcome.goalsAdded).toBe(0);
    expect(outcome.integrations).toEqual([]);
  });
});
