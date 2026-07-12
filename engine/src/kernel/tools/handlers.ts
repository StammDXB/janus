// engine/src/kernel/tools/handlers.ts
// V1 tool handlers — realm-scoped, fail-safe, no silent error swallowing.

import type { Tool, ToolCtx, ToolResult } from "./types.js";
import { retrieveMemory } from "../memory/retrieve.js";
import { rememberMemory } from "../memory/remember.js";
import type { MemoryType } from "../memory/record.js";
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
import { listIntegrations } from "../integrations/integration.js";
import { readGoals, GOAL_DOMAINS } from "../goals/goals.js";
import { engagePause } from "../control/killswitch.js";
import { reflectMemory } from "../memory/reflect.js";
import { reindexMemory } from "../memory/index-db.js";
import { LlmScorer } from "../memory/scorer.js";
import { authorEphemeralSkill } from "../skills/author.js";
import { CORPUS_TOOLS } from "./corpus-tools.js";
import { KERNEL_WEB_TOOLS } from "./web-tools.js";
// AGENT_TOOLS import intentionally omitted — agent.run is temporarily out of the
// chat schema (see V1_TOOLS below); the tool + its tests still live in agent-tools.ts.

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
      // Ground truth: the realm's installed integrations (e.g. apple-reminders,
      // apple-calendar) with their live status — so capabilities.list matches its
      // own description ("tools, durable skills, and active integrations").
      const integrations = listIntegrations(ctx.dataRoot, ctx.realm).map((r) => ({
        name: r.name,
        surface: r.surface,
        status: r.status,
        scopes: r.scopes,
      }));
      return { ok: true, data: { tools, skills, integrations } };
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
// 9. system.pause — engage your own killswitch (reversible)
// ---------------------------------------------------------------------------

const systemPauseTool: Tool = {
  name: "system.pause",
  description: "Pause yourself — engage the killswitch so no further model calls run until resumed.",
  autonomy: "local-mutation",
  validate(args) {
    const reason =
      typeof args === "object" && args !== null && typeof (args as Record<string, unknown>).reason === "string"
        ? ((args as Record<string, unknown>).reason as string)
        : "chat pause";
    return { ok: true, args: { reason } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      engagePause(args.reason, ctx.now);
      return { ok: true, data: { paused: true, reason: args.reason } };
    } catch (e) {
      return wrapError("system.pause", e);
    }
  },
};

// NOTE: there is deliberately NO system.resume tool. Releasing the killswitch is
// operator-only (panel Resume button / `janus resume`). If Janus could resume
// itself, it would defeat the killswitch the operator holds. Janus can pause
// itself; only the operator brings it back.

// ---------------------------------------------------------------------------
// 11. memory.reindex — rebuild the search index (cache only; safe)
// ---------------------------------------------------------------------------

const memoryReindexTool: Tool = {
  name: "memory.reindex",
  description: "Rebuild your memory search index from the files (the index is a rebuildable cache).",
  autonomy: "local-mutation",
  validate(_args) {
    return { ok: true, args: {} };
  },
  async handler(_args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      return { ok: true, data: reindexMemory(ctx.dataRoot) };
    } catch (e) {
      return wrapError("memory.reindex", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 12. memory.reflect — distil episodic memories into semantic ones (needs a model)
// ---------------------------------------------------------------------------

const memoryReflectTool: Tool = {
  name: "memory.reflect",
  description: "Distil your recent episodic memories into durable semantic ones.",
  autonomy: "local-mutation",
  validate(_args) {
    return { ok: true, args: {} };
  },
  async handler(_args, ctx: ToolCtx): Promise<ToolResult> {
    if (!ctx.llm) {
      return { ok: false, error: "memory.reflect needs a model, and none is available in this context" };
    }
    try {
      const result = await reflectMemory({
        dataRoot: ctx.dataRoot,
        realm: ctx.realm,
        llm: ctx.llm,
        now: ctx.now,
        scorer: new LlmScorer(ctx.llm),
      });
      return { ok: true, data: result };
    } catch (e) {
      return wrapError("memory.reflect", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 14. memory.remember — store a judged fact (needs a model to score importance)
// ---------------------------------------------------------------------------

const REMEMBER_MAX_BODY = 2000;
const MTYPES: MemoryType[] = ["episodic", "semantic", "procedural"];

const memoryRememberTool: Tool = {
  name: "memory.remember",
  description: "Store a fact for durable recall. Model-initiated writes always go through the importance gate.",
  autonomy: "local-mutation",
  validate(args) {
    const bodyR = requireString(args, "body");
    if (!bodyR.ok) return bodyR;
    if (bodyR.value.length > REMEMBER_MAX_BODY) {
      return { ok: false, error: `args.body must be <= ${REMEMBER_MAX_BODY} characters` };
    }
    const raw = args as Record<string, unknown>;
    const mtype = raw.mtype;
    if (mtype !== undefined && !MTYPES.includes(mtype as MemoryType)) {
      return { ok: false, error: `args.mtype must be one of ${MTYPES.join("|")}` };
    }
    const tags = raw.tags;
    if (tags !== undefined && (!Array.isArray(tags) || !tags.every((t) => typeof t === "string"))) {
      return { ok: false, error: "args.tags must be an array of strings" };
    }
    return {
      ok: true,
      args: {
        body: bodyR.value,
        mtype: (mtype as MemoryType | undefined) ?? "semantic",
        tags: (tags as string[] | undefined) ?? [],
      },
    };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    if (!ctx.llm) {
      return { ok: false, error: "memory.remember needs a model, and none is available in this context" };
    }
    try {
      const result = await rememberMemory({
        dataRoot: ctx.dataRoot,
        realm: ctx.realm,
        body: args.body,
        mtype: args.mtype,
        provenance: "agent",
        tags: args.tags,
        now: ctx.now,
        scorer: new LlmScorer(ctx.llm),
      });
      return { ok: true, data: result };
    } catch (e) {
      return wrapError("memory.remember", e);
    }
  },
};

// ---------------------------------------------------------------------------
// 13. skill.author — author yourself a new ephemeral skill (self-build)
// ---------------------------------------------------------------------------

const skillAuthorTool: Tool = {
  name: "skill.author",
  description: "Author yourself a new ephemeral skill (name, description, body) to handle a recurring task.",
  autonomy: "local-mutation",
  validate(args) {
    const n = requireString(args, "name");
    if (!n.ok) return n;
    const d = requireString(args, "description");
    if (!d.ok) return d;
    const b = requireString(args, "body");
    if (!b.ok) return b;
    return { ok: true, args: { name: n.value, description: d.value, body: b.value } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const path = authorEphemeralSkill({
        dataRoot: ctx.dataRoot,
        realm: ctx.realm,
        name: args.name,
        description: args.description,
        body: args.body,
      });
      return { ok: true, data: { authored: args.name, path } };
    } catch (e) {
      return wrapError("skill.author", e);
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
  systemPauseTool,
  memoryReindexTool,
  memoryReflectTool,
  skillAuthorTool,
  memoryRememberTool,
  ...CORPUS_TOOLS,
  ...KERNEL_WEB_TOOLS,
  // AGENT_TOOLS (agent.run / hands) temporarily removed from the CHAT schema:
  // a hands session BLOCKS the chat HTTP reply, so a long or hung session froze
  // the whole cockpit (observed: 4 concurrent sessions, two hung 10+ min, the
  // channel dead). It is re-added as ASYNC background sessions — start-and-stream,
  // never block, global concurrency cap, a Stop button — in the Claude-Code-parity
  // milestone (P2). Hands remain available at the CLI via `janus do`.
];
