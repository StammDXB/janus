// engine/test/onboarding-profile.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeUserProfile, writePersona } from "../src/kernel/onboarding/profile.js";

const NOW = "2026-06-23T10:00:00Z";
const answers = {
  role: "Marketing architect", goals: "Win 3 retainers", communicationStyle: "Direct, AI-time",
  boundaries: "No public em-dashes", doneMeans: "Tests pass", wellDoneMeans: "Verified + visualized",
};

describe("BC6 profile + persona writers", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-profile-")); initData(dir); });

  it("writes a provenance-tagged USER.md under the realm", () => {
    const p = writeUserProfile(dir, "business", answers, NOW);
    expect(p).toContain(join("foundation", "business", "USER.md"));
    const text = readFileSync(p, "utf8");
    expect(text).toContain("provenance: operator-stated");
    expect(text).toContain("Marketing architect");
    expect(text).toContain("Win 3 retainers");
  });

  it("writes an evolvable persona.md under the realm", () => {
    const p = writePersona(dir, "business", { style: "crisp", register: "operator" }, NOW);
    const text = readFileSync(p, "utf8");
    expect(text).toContain("crisp");
    expect(text).toContain("operator");
  });

  it("rejects writeUserProfile when an answer contains a secret token", () => {
    const secretAnswers = { ...answers, role: "key sk-ABCD0123456789xyz" };
    expect(() => writeUserProfile(dir, "business", secretAnswers, NOW)).toThrow(/secret detected in onboarding input/);
  });

  it("rejects writePersona when style contains a secret token", () => {
    expect(() => writePersona(dir, "business", { style: "sk-ABCD0123456789xyz", register: "operator" }, NOW)).toThrow(/secret detected in onboarding input/);
  });
});
