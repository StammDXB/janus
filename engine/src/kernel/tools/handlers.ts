// engine/src/kernel/tools/handlers.ts
// V1 tool handlers — realm-scoped, fail-safe, no silent error swallowing.

import type { Tool, ToolCtx, ToolResult } from "./types.js";
import { retrieveMemory } from "../memory/retrieve.js";
import { listSkills, readSkill } from "../skills/skill.js";
import {
  RealAppleRunner,
  listReminders,
  createReminder,
  listEvents,
  createEvent,
  APPLE_REMINDERS_ARTIFACT,
  APPLE_CALENDAR_ARTIFACT,
} from "../integrations/apple.js";
import { activateIntegration } from "../integrations/lifecycle.js";
import { readGoals, GOAL_DOMAINS } from "../goals/goals.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requireString(args: unknown, key: string): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof args !== "object" || args === null) {
    return { ok: false, error: `args must be an object` };
  }
  const val = (args as Record<string, unknown>)[key];
  if (typeof val !== "string" || val.trim() === "") {
    return { ok: false, error: `args.${key} must be a non-empty string` };
  }
  return { ok: true, value: val };
}

function wrapError(name: string, e: unknown): ToolResult {
  return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
}

// ---------------------------------------------------------------------------
// 1. memory.recall
// ---------------------------------------------------------------------------

const memoryRecallTool: Tool = {
  name: "memory.recall",
  description: "Search Janus memory for context relevant to a query.",
  autonomy: "read",
  validate(args) {
    const r = requireString(args, "query");
    if (!r.ok) return r;
    return { ok: true, args: { query: r.value } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const result = retrieveMemory(ctx.dataRoot, ctx.realm, args.query, ctx.now);
      return { ok: true, data: result };
    } catch (e) {
      return wrapError("memory.recall", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 2. capabilities.list
// ---------------------------------------------------------------------------

const capabilitiesListTool: Tool = {
  name: "capabilities.list",
  description: "List all available tools, durable skills, and active integrations.",
  autonomy: "read",
  validate(_args) {
    return { ok: true, args: {} };
  },
  async handler(_args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const tools = V1_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        autonomy: t.autonomy,
      }));
      const skills = listSkills(ctx.dataRoot, ctx.realm, "durable");
      return { ok: true, data: { tools, skills } };
    } catch (e) {
      return wrapError("capabilities.list", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 3. skill.run
// ---------------------------------------------------------------------------

const skillRunTool: Tool = {
  name: "skill.run",
  description: "Load and return a named durable skill's instructions.",
  autonomy: "read",
  validate(args) {
    const r = requireString(args, "name");
    if (!r.ok) return r;
    return { ok: true, args: { name: r.value } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const known = listSkills(ctx.dataRoot, ctx.realm, "durable");
      if (!known.includes(args.name)) {
        return { ok: false, error: `unknown skill: ${args.name}` };
      }
      const skill = readSkill(ctx.dataRoot, ctx.realm, "durable", args.name);
      return { ok: true, data: { instructions: skill.body } };
    } catch (e) {
      return wrapError("skill.run", e);
    }
  },
};

// ---------------------------------------------------------------------------
// Apple integration helpers
// ---------------------------------------------------------------------------

const REMINDERS_NOT_ACTIVE_MSG =
  "apple-reminders is not active — run: janus integration install apple-reminders && janus integration activate apple-reminders";

const CALENDAR_NOT_ACTIVE_MSG =
  "apple-calendar is not active — run: janus integration install apple-calendar && janus integration activate apple-calendar";

function getRunner(ctx: ToolCtx) {
  return ctx.runner ?? new RealAppleRunner();
}

/**
 * Safe wrapper around activateIntegration.
 * readIntegration throws ENOENT if the integration file doesn't exist yet —
 * treat that as "not installed" rather than letting the error bubble up.
 */
function safeActivate(ctx: ToolCtx, name: string, artifactBytes: string): { active: boolean; reason: string } {
  try {
    return activateIntegration({ dataRoot: ctx.dataRoot, realm: ctx.realm, name, artifactBytes });
  } catch {
    return { active: false, reason: `integration ${name} is not installed` };
  }
}

// ---------------------------------------------------------------------------
// 4. reminders.list
// ---------------------------------------------------------------------------

const remindersListTool: Tool = {
  name: "reminders.list",
  description: "List incomplete reminders from Apple Reminders. Requires apple-reminders integration.",
  autonomy: "read",
  validate(_args) {
    return { ok: true, args: {} };
  },
  async handler(_args, ctx: ToolCtx): Promise<ToolResult> {
    const activation = safeActivate(ctx, "apple-reminders", APPLE_REMINDERS_ARTIFACT);
    if (!activation.active) {
      return { ok: false, error: REMINDERS_NOT_ACTIVE_MSG };
    }
    try {
      const runner = getRunner(ctx);
      const reminders = listReminders(runner);
      return { ok: true, data: { reminders } };
    } catch (e) {
      return wrapError("reminders.list", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 5. reminders.create
// ---------------------------------------------------------------------------

const remindersCreateTool: Tool = {
  name: "reminders.create",
  description: "Create a new reminder in Apple Reminders. Requires apple-reminders integration.",
  autonomy: "local-mutation",
  validate(args) {
    const r = requireString(args, "title");
    if (!r.ok) return r;
    return { ok: true, args: { title: r.value } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    const activation = safeActivate(ctx, "apple-reminders", APPLE_REMINDERS_ARTIFACT);
    if (!activation.active) {
      return { ok: false, error: REMINDERS_NOT_ACTIVE_MSG };
    }
    try {
      const runner = getRunner(ctx);
      createReminder(runner, args.title);
      return { ok: true, data: { created: args.title } };
    } catch (e) {
      return wrapError("reminders.create", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 6. calendar.list
// ---------------------------------------------------------------------------

const calendarListTool: Tool = {
  name: "calendar.list",
  description: "List events from a named Apple Calendar. Requires apple-calendar integration.",
  autonomy: "read",
  validate(args) {
    const r = requireString(args, "calendar");
    if (!r.ok) return r;
    return { ok: true, args: { calendar: r.value } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    const activation = safeActivate(ctx, "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    if (!activation.active) {
      return { ok: false, error: CALENDAR_NOT_ACTIVE_MSG };
    }
    try {
      const runner = getRunner(ctx);
      const events = listEvents(runner, args.calendar);
      return { ok: true, data: { events } };
    } catch (e) {
      return wrapError("calendar.list", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 7. calendar.create
// ---------------------------------------------------------------------------

const calendarCreateTool: Tool = {
  name: "calendar.create",
  description: "Create an event in a named Apple Calendar. Requires apple-calendar integration.",
  autonomy: "local-mutation",
  validate(args) {
    const calR = requireString(args, "calendar");
    if (!calR.ok) return calR;
    const sumR = requireString(args, "summary");
    if (!sumR.ok) return sumR;
    return { ok: true, args: { calendar: calR.value, summary: sumR.value } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    const activation = safeActivate(ctx, "apple-calendar", APPLE_CALENDAR_ARTIFACT);
    if (!activation.active) {
      return { ok: false, error: CALENDAR_NOT_ACTIVE_MSG };
    }
    try {
      const runner = getRunner(ctx);
      createEvent(runner, args.calendar, args.summary);
      return { ok: true, data: { created: args.summary } };
    } catch (e) {
      return wrapError("calendar.create", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 8. goals.list
// ---------------------------------------------------------------------------

const goalsListTool: Tool = {
  name: "goals.list",
  description: "List goals for the current realm, optionally filtered by domain.",
  autonomy: "read",
  validate(args) {
    if (typeof args !== "object" || args === null) {
      return { ok: true, args: {} };
    }
    const { domain } = args as Record<string, unknown>;
    if (domain === undefined) {
      return { ok: true, args: {} };
    }
    if (!(GOAL_DOMAINS as string[]).includes(domain as string)) {
      return { ok: false, error: `invalid goal domain: ${domain}` };
    }
    return { ok: true, args: { domain: domain as string } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const all = readGoals(ctx.dataRoot, ctx.realm);
      const goals = args.domain ? all.filter((g) => g.domain === args.domain) : all;
      return { ok: true, data: { goals } };
    } catch (e) {
      return wrapError("goals.list", e);
    }
  },
};

// ---------------------------------------------------------------------------
// V1_TOOLS — the canonical tool registry
// ---------------------------------------------------------------------------

export const V1_TOOLS: Tool[] = [
  memoryRecallTool,
  capabilitiesListTool,
  skillRunTool,
  remindersListTool,
  remindersCreateTool,
  calendarListTool,
  calendarCreateTool,
  goalsListTool,
];
