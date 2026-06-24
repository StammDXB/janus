// engine/test/tools-handlers.test.ts
// TDD: tests written BEFORE handlers.ts exists.
// Covers: memory.recall, capabilities.list, skill.run,
//         reminders.list, reminders.create, calendar.list, calendar.create,
//         goals.list

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";
import { FakeAppleRunner } from "../src/kernel/integrations/apple.js";
import { writeSkill } from "../src/kernel/skills/skill.js";
import { appendRegistryEntry, sha256Hex } from "../src/kernel/integrations/registry.js";
import { writeIntegration } from "../src/kernel/integrations/integration.js";
import {
  APPLE_REMINDERS_ARTIFACT,
  APPLE_CALENDAR_ARTIFACT,
} from "../src/kernel/integrations/apple.js";
import { writeGoals } from "../src/kernel/goals/goals.js";
import type { Goal } from "../src/kernel/goals/goals.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NOW = "2026-06-24T00:00:00Z";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "janus-handlers-"));
}

function makeCtx(dataRoot: string, runner?: FakeAppleRunner): ToolCtx {
  return { dataRoot, realm: "personal", now: NOW, runner };
}

/** Seed a durable skill so skill.run has something real to find. */
function seedSkill(dataRoot: string, realm: "personal" | "business", slug: string, body: string) {
  writeSkill(dataRoot, { name: slug, description: `Test skill ${slug}`, realm, tier: "durable", body });
}

/**
 * Seed an installed integration so activateIntegration returns active=true.
 * Mirrors the pattern from integrations-lifecycle.test.ts.
 */
function seedIntegration(dataRoot: string, realm: "personal" | "business", name: string, artifactBytes: string) {
  appendRegistryEntry(dataRoot, {
    id: name,
    kind: "osascript",
    version: "1.0.0",
    sha256: sha256Hex(artifactBytes),
    source: "local",
    vettedAt: NOW,
  });
  writeIntegration(dataRoot, {
    name,
    realm,
    registryId: name,
    surface: name.replace("apple-", ""),
    scopes: "read,create",
    autonomyDial: "A1",
    status: "installed",
    installedAt: NOW,
  });
}

function findTool(name: string) {
  const t = V1_TOOLS.find((t) => t.name === name);
  if (!t) throw new Error(`Tool not found in V1_TOOLS: ${name}`);
  return t;
}

// ---------------------------------------------------------------------------
// V1_TOOLS export
// ---------------------------------------------------------------------------

describe("V1_TOOLS export", () => {
  it("exports an array with at least 7 tools", () => {
    expect(Array.isArray(V1_TOOLS)).toBe(true);
    expect(V1_TOOLS.length).toBeGreaterThanOrEqual(7);
    const names = V1_TOOLS.map((t) => t.name);
    expect(names).toContain("memory.recall");
    expect(names).toContain("capabilities.list");
    expect(names).toContain("skill.run");
    expect(names).toContain("reminders.list");
    expect(names).toContain("reminders.create");
    expect(names).toContain("calendar.list");
    expect(names).toContain("calendar.create");
  });

  it("every tool has name, description, autonomy, validate, handler", () => {
    for (const t of V1_TOOLS) {
      expect(typeof t.name).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(["read", "local-mutation", "gated"]).toContain(t.autonomy);
      expect(typeof t.validate).toBe("function");
      expect(typeof t.handler).toBe("function");
    }
  });
});

// ---------------------------------------------------------------------------
// memory.recall
// ---------------------------------------------------------------------------

describe("memory.recall", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns {ok:true, data:{core, relevant}} on a fresh dataRoot (no index)", async () => {
    dir = tmp();
    const tool = findTool("memory.recall");
    const ctx = makeCtx(dir);
    const result = await tool.handler({ query: "anything" }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { core: unknown[]; relevant: unknown[] };
    expect(Array.isArray(data.core)).toBe(true);
    expect(Array.isArray(data.relevant)).toBe(true);
  });

  it("validate rejects empty query", () => {
    dir = tmp();
    const tool = findTool("memory.recall");
    const r = tool.validate({ query: "" });
    expect(r.ok).toBe(false);
  });

  it("validate rejects missing query", () => {
    dir = tmp();
    const tool = findTool("memory.recall");
    const r = tool.validate({});
    expect(r.ok).toBe(false);
  });

  it("validate accepts non-empty query", () => {
    dir = tmp();
    const tool = findTool("memory.recall");
    const r = tool.validate({ query: "how do I do X?" });
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'read'", () => {
    dir = tmp();
    expect(findTool("memory.recall").autonomy).toBe("read");
  });
});

// ---------------------------------------------------------------------------
// capabilities.list
// ---------------------------------------------------------------------------

describe("capabilities.list", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns tools array containing at least the 7 v1 tool names", async () => {
    dir = tmp();
    const tool = findTool("capabilities.list");
    const ctx = makeCtx(dir);
    const result = await tool.handler({}, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { tools: { name: string }[]; skills: string[] };
    expect(Array.isArray(data.tools)).toBe(true);
    const names = data.tools.map((t) => t.name);
    expect(names).toContain("memory.recall");
    expect(names).toContain("skill.run");
    expect(names).toContain("reminders.create");
  });

  it("each tool entry has name, description, autonomy", async () => {
    dir = tmp();
    const result = await findTool("capabilities.list").handler({}, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { tools: { name: string; description: string; autonomy: string }[] };
    for (const t of data.tools) {
      expect(typeof t.name).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(typeof t.autonomy).toBe("string");
    }
  });

  it("returns skills array (empty if no durable skills in realm)", async () => {
    dir = tmp();
    const result = await findTool("capabilities.list").handler({}, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { skills: string[] };
    expect(Array.isArray(data.skills)).toBe(true);
  });

  it("includes a seeded durable skill in the skills list", async () => {
    dir = tmp();
    seedSkill(dir, "personal", "my-skill", "Do something useful.");
    const result = await findTool("capabilities.list").handler({}, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { skills: string[] };
    expect(data.skills).toContain("my-skill");
  });

  it("validate accepts empty args object", () => {
    const r = findTool("capabilities.list").validate({});
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'read'", () => {
    expect(findTool("capabilities.list").autonomy).toBe("read");
  });
});

// ---------------------------------------------------------------------------
// skill.run
// ---------------------------------------------------------------------------

describe("skill.run", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns {ok:true, data:{instructions}} for a known durable skill", async () => {
    dir = tmp();
    const body = "# My Skill\nDo X then Y.";
    seedSkill(dir, "personal", "test-skill", body);
    const result = await findTool("skill.run").handler({ name: "test-skill" }, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { instructions: string };
    expect(data.instructions).toBe(body);
  });

  it("returns {ok:false, error:'unknown skill: <name>'} for unknown skill", async () => {
    dir = tmp();
    const result = await findTool("skill.run").handler({ name: "does-not-exist" }, makeCtx(dir));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/unknown skill.*does-not-exist/i);
  });

  it("validate rejects missing name", () => {
    const r = findTool("skill.run").validate({});
    expect(r.ok).toBe(false);
  });

  it("validate rejects empty name", () => {
    const r = findTool("skill.run").validate({ name: "" });
    expect(r.ok).toBe(false);
  });

  it("validate accepts a valid name string", () => {
    const r = findTool("skill.run").validate({ name: "my-skill" });
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'read'", () => {
    expect(findTool("skill.run").autonomy).toBe("read");
  });
});

// ---------------------------------------------------------------------------
// reminders.list
// ---------------------------------------------------------------------------

describe("reminders.list", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns {ok:false} with helpful error when integration is NOT active (no ref installed)", async () => {
    dir = tmp();
    const runner = new FakeAppleRunner([]);
    const result = await findTool("reminders.list").handler({}, makeCtx(dir, runner));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/apple-reminders/i);
  });

  it("returns {ok:true, data:{reminders:[]}} with active integration + FakeAppleRunner returning empty string", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-reminders", APPLE_REMINDERS_ARTIFACT);
    const runner = new FakeAppleRunner([""]); // empty reminders list
    const result = await findTool("reminders.list").handler({}, makeCtx(dir, runner));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { reminders: string[] };
    expect(Array.isArray(data.reminders)).toBe(true);
  });

  it("returns reminders from FakeAppleRunner response", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-reminders", APPLE_REMINDERS_ARTIFACT);
    const runner = new FakeAppleRunner(["Buy milk, Walk dog, Call mom"]);
    const result = await findTool("reminders.list").handler({}, makeCtx(dir, runner));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { reminders: string[] };
    expect(data.reminders).toContain("Buy milk");
    expect(data.reminders).toContain("Walk dog");
    expect(data.reminders).toContain("Call mom");
  });

  it("validate accepts empty args", () => {
    const r = findTool("reminders.list").validate({});
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'read'", () => {
    expect(findTool("reminders.list").autonomy).toBe("read");
  });
});

// ---------------------------------------------------------------------------
// reminders.create
// ---------------------------------------------------------------------------

describe("reminders.create", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns {ok:false} with error message when integration is NOT active", async () => {
    dir = tmp();
    const runner = new FakeAppleRunner([]);
    const result = await findTool("reminders.create").handler({ title: "Test reminder" }, makeCtx(dir, runner));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/apple-reminders/i);
    expect(result.error).toMatch(/install|activate/i);
  });

  it("returns {ok:true, data:{created:<title>}} with active integration + FakeAppleRunner", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-reminders", APPLE_REMINDERS_ARTIFACT);
    const runner = new FakeAppleRunner(["ok"]);
    const result = await findTool("reminders.create").handler({ title: "Test reminder" }, makeCtx(dir, runner));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { created: string };
    expect(data.created).toBe("Test reminder");
  });

  it("calls runner with the title", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-reminders", APPLE_REMINDERS_ARTIFACT);
    const runner = new FakeAppleRunner(["ok"]);
    await findTool("reminders.create").handler({ title: "My item" }, makeCtx(dir, runner));
    expect(runner.calls.length).toBe(1);
    expect(runner.calls[0].args).toContain("My item");
  });

  it("validate rejects missing title", () => {
    const r = findTool("reminders.create").validate({});
    expect(r.ok).toBe(false);
  });

  it("validate rejects empty title", () => {
    const r = findTool("reminders.create").validate({ title: "" });
    expect(r.ok).toBe(false);
  });

  it("validate accepts a non-empty title", () => {
    const r = findTool("reminders.create").validate({ title: "Buy groceries" });
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'local-mutation'", () => {
    expect(findTool("reminders.create").autonomy).toBe("local-mutation");
  });
});

// ---------------------------------------------------------------------------
// calendar.list
// ---------------------------------------------------------------------------

describe("calendar.list", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns {ok:false} with error when integration is NOT active", async () => {
    dir = tmp();
    const runner = new FakeAppleRunner([]);
    const result = await findTool("calendar.list").handler({ calendar: "Personal" }, makeCtx(dir, runner));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/apple-calendar/i);
  });

  it("returns {ok:true, data:{events:[]}} with active integration + FakeAppleRunner", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    const runner = new FakeAppleRunner([""]); // empty calendar
    const result = await findTool("calendar.list").handler({ calendar: "Personal" }, makeCtx(dir, runner));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { events: string[] };
    expect(Array.isArray(data.events)).toBe(true);
  });

  it("returns events from FakeAppleRunner", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    const runner = new FakeAppleRunner(["Team standup, Lunch with Alice, Sprint review"]);
    const result = await findTool("calendar.list").handler({ calendar: "Work" }, makeCtx(dir, runner));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { events: string[] };
    expect(data.events).toContain("Team standup");
    expect(data.events).toContain("Lunch with Alice");
  });

  it("passes calendar name to runner", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    const runner = new FakeAppleRunner(["Meeting"]);
    await findTool("calendar.list").handler({ calendar: "Home" }, makeCtx(dir, runner));
    expect(runner.calls[0].args).toContain("Home");
  });

  it("validate rejects missing calendar", () => {
    const r = findTool("calendar.list").validate({});
    expect(r.ok).toBe(false);
  });

  it("validate rejects empty calendar", () => {
    const r = findTool("calendar.list").validate({ calendar: "" });
    expect(r.ok).toBe(false);
  });

  it("validate accepts a valid calendar name", () => {
    const r = findTool("calendar.list").validate({ calendar: "Work" });
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'read'", () => {
    expect(findTool("calendar.list").autonomy).toBe("read");
  });
});

// ---------------------------------------------------------------------------
// calendar.create
// ---------------------------------------------------------------------------

describe("calendar.create", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("returns {ok:false} with helpful error when integration NOT active", async () => {
    dir = tmp();
    const runner = new FakeAppleRunner([]);
    const result = await findTool("calendar.create").handler(
      { calendar: "Personal", summary: "Doctor appointment" },
      makeCtx(dir, runner),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatch(/apple-calendar/i);
    expect(result.error).toMatch(/install|activate/i);
  });

  it("returns {ok:true, data:{created:<summary>}} with active integration + FakeAppleRunner", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    const runner = new FakeAppleRunner(["ok"]);
    const result = await findTool("calendar.create").handler(
      { calendar: "Personal", summary: "Doctor appointment" },
      makeCtx(dir, runner),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { created: string };
    expect(data.created).toBe("Doctor appointment");
  });

  it("calls runner with calendar and summary", async () => {
    dir = tmp();
    seedIntegration(dir, "personal", "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    const runner = new FakeAppleRunner(["ok"]);
    await findTool("calendar.create").handler({ calendar: "Work", summary: "Sprint planning" }, makeCtx(dir, runner));
    expect(runner.calls.length).toBe(1);
    expect(runner.calls[0].args).toContain("Work");
    expect(runner.calls[0].args).toContain("Sprint planning");
  });

  it("validate rejects missing calendar", () => {
    const r = findTool("calendar.create").validate({ summary: "Test" });
    expect(r.ok).toBe(false);
  });

  it("validate rejects missing summary", () => {
    const r = findTool("calendar.create").validate({ calendar: "Work" });
    expect(r.ok).toBe(false);
  });

  it("validate rejects empty calendar", () => {
    const r = findTool("calendar.create").validate({ calendar: "", summary: "Test" });
    expect(r.ok).toBe(false);
  });

  it("validate rejects empty summary", () => {
    const r = findTool("calendar.create").validate({ calendar: "Work", summary: "" });
    expect(r.ok).toBe(false);
  });

  it("validate accepts valid calendar and summary", () => {
    const r = findTool("calendar.create").validate({ calendar: "Work", summary: "Team meeting" });
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'local-mutation'", () => {
    expect(findTool("calendar.create").autonomy).toBe("local-mutation");
  });
});

// ---------------------------------------------------------------------------
// goals.list
// ---------------------------------------------------------------------------

describe("goals.list", () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const GOALS: Goal[] = [
    { domain: "professional", statement: "Land 3 retainer clients", createdAt: NOW },
    { domain: "economical", statement: "Save 10k by year end", createdAt: NOW },
    { domain: "professional", statement: "Publish a case study", createdAt: NOW },
  ];

  it("returns all goals when no domain filter is given", async () => {
    dir = tmp();
    writeGoals(dir, "personal", GOALS, NOW);
    const result = await findTool("goals.list").handler({}, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { goals: Goal[] };
    expect(Array.isArray(data.goals)).toBe(true);
    expect(data.goals.length).toBe(3);
  });

  it("returns only matching goals when a valid domain filter is given", async () => {
    dir = tmp();
    writeGoals(dir, "personal", GOALS, NOW);
    const result = await findTool("goals.list").handler({ domain: "professional" }, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { goals: Goal[] };
    expect(data.goals.length).toBe(2);
    for (const g of data.goals) {
      expect(g.domain).toBe("professional");
    }
  });

  it("returns empty goals array when realm has no goals", async () => {
    dir = tmp();
    const result = await findTool("goals.list").handler({}, makeCtx(dir));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { goals: Goal[] };
    expect(data.goals).toEqual([]);
  });

  it("validate returns {ok:false} for an invalid domain", () => {
    dir = tmp();
    const r = findTool("goals.list").validate({ domain: "invalid-domain" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(/invalid goal domain.*invalid-domain/i);
  });

  it("validate accepts empty args object", () => {
    dir = tmp();
    const r = findTool("goals.list").validate({});
    expect(r.ok).toBe(true);
  });

  it("validate accepts a valid domain string", () => {
    dir = tmp();
    const r = findTool("goals.list").validate({ domain: "economical" });
    expect(r.ok).toBe(true);
  });

  it("autonomy is 'read'", () => {
    expect(findTool("goals.list").autonomy).toBe("read");
  });
});
