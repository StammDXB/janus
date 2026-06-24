import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeSkill } from "../src/kernel/skills/skill.js";
import { reindexSkills, searchSkills } from "../src/kernel/skills/index-db.js";

describe("BC2 skills FTS5 index", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-skillidx-")); });

  it("indexes durable + ephemeral skills and searches within a realm", () => {
    writeSkill(dir, { name: "standup-brief", description: "daily standup operating brief", realm: "business", tier: "durable", body: "..." });
    writeSkill(dir, { name: "tmp-fmt", description: "scratch formatter", realm: "business", tier: "ephemeral", body: "..." });
    writeSkill(dir, { name: "journal", description: "evening journal prompt", realm: "personal", tier: "durable", body: "..." });
    const { indexed } = reindexSkills(dir);
    expect(indexed).toBe(3);
    const hits = searchSkills(dir, "business", "standup brief", 5);
    expect(hits.map((h) => h.name)).toContain("standup-brief");
    expect(hits.every((h) => h.realm === "business")).toBe(true); // realm wall in search
    const personal = searchSkills(dir, "personal", "standup", 5);
    expect(personal.map((h) => h.name)).not.toContain("standup-brief");
  });
});
