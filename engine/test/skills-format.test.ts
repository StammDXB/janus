// engine/test/skills-format.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { repoRoot } from "../src/config/paths.js";
import {
  serializeSkill, parseSkill, skillFile, writeSkill, readSkill, listSkills,
} from "../src/kernel/skills/skill.js";
import { assertNoCrossRealm } from "../src/kernel/realm.js";

function isIgnored(repo: string, rel: string): boolean {
  try { execFileSync("git", ["-C", repo, "check-ignore", rel], { stdio: "pipe" }); return true; }
  catch { return false; }
}

describe("BC2 SKILL.md format + storage", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-skill-")); });

  it("round-trips a SKILL.md record", () => {
    const rec = { name: "standup-brief", description: "daily brief", realm: "business" as const, tier: "durable" as const, body: "# Standup\nDo X." };
    expect(parseSkill(serializeSkill(rec))).toEqual(rec);
  });

  it("write/read/list a durable skill, realm-partitioned", () => {
    const rec = { name: "foo", description: "d", realm: "business" as const, tier: "durable" as const, body: "b" };
    const p = writeSkill(dir, rec);
    expect(p).toBe(skillFile(dir, "business", "durable", "foo"));
    expect(readSkill(dir, "business", "durable", "foo")).toEqual(rec);
    expect(listSkills(dir, "business", "durable")).toEqual(["foo"]);
    expect(listSkills(dir, "personal", "durable")).toEqual([]);
  });

  it("rejects a missing required field", () => {
    expect(() => parseSkill("---\nname: x\n---\nbody")).toThrow(/missing field/);
  });

  it("rejects an invalid realm", () => {
    expect(() => parseSkill("---\nname: x\ndescription: d\nrealm: bogus\ntier: durable\n---\nbody")).toThrow(/invalid realm/);
  });

  it("rejects realm: shared (not an execution realm for skills)", () => {
    expect(() => parseSkill("---\nname: x\ndescription: d\nrealm: shared\ntier: durable\n---\nbody")).toThrow(/invalid realm/);
  });

  it("the realm wall covers the skills path", () => {
    const personalSkills = join(dir, "skills", "personal");
    expect(() => assertNoCrossRealm(personalSkills, "business", dir)).toThrow(/Cross-realm/);
  });

  it("durable skills are git-tracked; other data stays ignored", () => {
    expect(isIgnored(repoRoot(), "data/skills/business/foo/SKILL.md")).toBe(false);
    expect(isIgnored(repoRoot(), "data/memory/business/core/x.md")).toBe(true);
    expect(isIgnored(repoRoot(), "data/scratch/skills/business/tmp/SKILL.md")).toBe(true);
  });
});
