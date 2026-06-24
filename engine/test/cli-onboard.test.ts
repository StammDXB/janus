// engine/test/cli-onboard.test.ts
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { makeScriptedAsker } from "../src/kernel/onboarding/asker.js";
import { runOnboardCommand } from "../src/cli/janus.js";
import type { Realm } from "../src/kernel/realm.js";

const temps: string[] = [];

function mkTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "janus-cli-onboard-"));
  initData(dir);
  temps.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0)) {
    rmSync(dir, { recursive: true });
  }
});

/** Build a scripted asker with the minimum answers for one full wizard run. */
function singleRealmAnswers(role: string): string[] {
  return [
    role,           // role
    "1",            // communicationStyle → "direct & concise"
    "none",         // boundaries
    "tests pass",   // doneMeans
    "verified",     // wellDoneMeans
    "crisp",        // personaStyle
    "advisor",      // personaRegister
    // 5 goal domains — skip all
    "", "", "", "", "",
    // 2 integrations — decline both
    "n", "n",
  ];
}

describe("runOnboardCommand", () => {
  it("writes USER.md containing the scripted role", async () => {
    const dataRoot = mkTmp();
    const printed: string[] = [];

    await runOnboardCommand({
      dataRoot,
      realms: ["business"],
      asker: makeScriptedAsker(singleRealmAnswers("ContentArchitect")),
      installer: async (_realm: Realm, _name: string) => ({ ok: true }),
      now: "2026-01-01T00:00:00Z",
      print: (s) => { printed.push(s); },
    });

    // USER.md must exist and contain the role (written to foundation/<realm>/)
    const userPath = join(dataRoot, "foundation", "business", "USER.md");
    expect(existsSync(userPath), "USER.md exists").toBe(true);
    const content = readFileSync(userPath, "utf8");
    expect(content).toContain("ContentArchitect");
  });

  it("prints a summary containing 'Next steps' and 'janus chat'", async () => {
    const dataRoot = mkTmp();
    const printed: string[] = [];

    await runOnboardCommand({
      dataRoot,
      realms: ["business"],
      asker: makeScriptedAsker(singleRealmAnswers("Operator")),
      installer: async (_realm: Realm, _name: string) => ({ ok: true }),
      now: "2026-01-01T00:00:00Z",
      print: (s) => { printed.push(s); },
    });

    const allOutput = printed.join("\n");
    expect(allOutput).toContain("Next steps");
    expect(allOutput).toContain("janus chat");
  });

  it("loops both realms when realms=['business','personal']", async () => {
    const dataRoot = mkTmp();
    const printed: string[] = [];

    // Provide answers for two full wizard runs
    const answers = [...singleRealmAnswers("CEO"), ...singleRealmAnswers("CEO")];

    await runOnboardCommand({
      dataRoot,
      realms: ["business", "personal"],
      asker: makeScriptedAsker(answers),
      installer: async (_realm: Realm, _name: string) => ({ ok: true }),
      now: "2026-01-01T00:00:00Z",
      print: (s) => { printed.push(s); },
    });

    const allOutput = printed.join("\n");
    expect(allOutput).toContain("Onboarding complete for business");
    expect(allOutput).toContain("Onboarding complete for personal");
  });

  it("installer failure surfaces skipped reason in summary", async () => {
    const dataRoot = mkTmp();
    const printed: string[] = [];

    // Answers: accept apple-reminders, decline apple-calendar
    const answers = [
      "Analyst", "1", "none", "done", "clean", "terse", "operator",
      "", "", "", "", "",
      "y",  // accept apple-reminders → installer returns ok:false
      "n",  // decline apple-calendar
    ];

    await runOnboardCommand({
      dataRoot,
      realms: ["business"],
      asker: makeScriptedAsker(answers),
      installer: async (_realm: Realm, name: string) => ({
        ok: false,
        reason: `cloud-walled: ${name}`,
      }),
      now: "2026-01-01T00:00:00Z",
      print: (s) => { printed.push(s); },
    });

    const allOutput = printed.join("\n");
    // The skipped reason should appear in the summary
    expect(allOutput).toContain("apple-reminders: skipped");
    expect(allOutput).toContain("cloud-walled: apple-reminders");
  });
});
