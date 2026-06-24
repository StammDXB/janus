// engine/test/skills-prompt.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { writeSkill } from "../src/kernel/skills/skill.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC2 durable skills are invokable via the system prompt", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-skillprompt-")); initData(dir); });

  it("lists a realm's durable skill in the prompt and respects the realm wall", () => {
    writeSkill(dir, { name: "standup-brief", description: "daily operating brief", realm: "business", tier: "durable", body: "..." });
    const biz = buildSystemPrompt(dir, "business", "hi", NOW);
    expect(biz).toContain("## Available skills");
    expect(biz).toContain("standup-brief: daily operating brief");
    const per = buildSystemPrompt(dir, "personal", "hi", NOW);
    expect(per).not.toContain("standup-brief");
  });
});
