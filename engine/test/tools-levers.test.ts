// engine/test/tools-levers.test.ts
// P2: chat levers — Janus can pause/resume itself, reindex + reflect memory,
// and author itself a new ephemeral skill, all from the tool loop.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { initData } from "../src/cli/init.js";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";
import type { LLMPort } from "../src/kernel/model/port.js";
import { isPaused } from "../src/kernel/control/killswitch.js";
import { listSkills } from "../src/kernel/skills/skill.js";

const NOW = "2026-06-24T00:00:00Z";

function setup(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-levers-"));
  initData(d);
  return d;
}

function tool(name: string) {
  const t = V1_TOOLS.find((t) => t.name === name);
  if (!t) throw new Error(`tool not registered: ${name}`);
  return t;
}

const fakeLLM: LLMPort = { complete: async () => ({ text: "ok", model: "fake" }) };

function ctx(dataRoot: string, extra: Partial<ToolCtx> = {}): ToolCtx {
  return { dataRoot, realm: "business", now: NOW, ...extra };
}

async function run(name: string, args: Record<string, unknown>, c: ToolCtx) {
  const t = tool(name);
  const v = t.validate(args);
  if (!v.ok) return { ok: false as const, error: v.error };
  return t.handler(v.args, c);
}

describe("system.pause (resume is operator-only)", () => {
  it("pause engages the killswitch", async () => {
    const d = setup();
    expect((await run("system.pause", {}, ctx(d))).ok).toBe(true);
    expect(isPaused(d)).toBe(true);
  });

  it("does NOT expose a self-resume tool (Janus cannot release the operator's killswitch)", () => {
    expect(V1_TOOLS.find((t) => t.name === "system.resume")).toBeUndefined();
  });
});

describe("memory.reindex", () => {
  it("rebuilds the index and returns ok", async () => {
    const d = setup();
    const r = await run("memory.reindex", {}, ctx(d));
    expect(r.ok).toBe(true);
  });
});

describe("memory.reflect", () => {
  it("errors clearly when no llm is in context", async () => {
    const d = setup();
    const r = await run("memory.reflect", {}, ctx(d)); // no llm
    expect(r.ok).toBe(false);
  });

  it("runs when an llm is in context", async () => {
    const d = setup();
    const r = await run("memory.reflect", {}, ctx(d, { llm: fakeLLM }));
    expect(r.ok).toBe(true);
  });
});

describe("skill.author", () => {
  it("authors a new ephemeral skill for the realm", async () => {
    const d = setup();
    const r = await run(
      "skill.author",
      { name: "standup-brief", description: "daily brief", body: "Summarize the day." },
      ctx(d),
    );
    expect(r.ok).toBe(true);
    expect(listSkills(d, "business", "ephemeral")).toContain("standup-brief");
  });

  it("rejects an invalid skill name with a clear error (does not throw)", async () => {
    const d = setup();
    const r = await run("skill.author", { name: "Bad Name!", description: "x", body: "y" }, ctx(d));
    expect(r.ok).toBe(false);
  });
});
