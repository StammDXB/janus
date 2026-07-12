// engine/test/agent-tools.test.ts
// Covers the agent.run (hands) tool: registered in V1_TOOLS, validate()
// rejects missing task/cwd, the handler drives a governed agent turn to
// completion via an injected FakeAgentPort (no real session spawns), refuses
// outside the business realm (personal is cloud-walled), and fails loud when
// no agentPortFactory is wired into ctx (pure-read contexts).

import { describe, it, expect } from "vitest";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";
import { FakeAgentPort } from "../src/kernel/agent/adapters/fake-agent.js";
import type { AgentPort, AgentTurnResult } from "../src/kernel/agent/port.js";

const NOW = "2026-07-12T00:00:00.000Z";

function findTool(name: string) {
  const t = V1_TOOLS.find((t) => t.name === name);
  if (!t) throw new Error(`Tool not found in V1_TOOLS: ${name}`);
  return t;
}

function makeCtx(overrides?: Partial<ToolCtx>): ToolCtx {
  return { dataRoot: "/unused", realm: "business", now: NOW, ...overrides };
}

function makeFakePortFactory(): (jobId: string) => AgentPort {
  const result: AgentTurnResult = {
    text: "done",
    stopReason: "end_turn",
    sessionId: "sess-1",
    numTurns: 2,
    permissionDenialCount: 0,
  };
  const fake = new FakeAgentPort({
    events: [
      { kind: "text-delta", text: "hello " },
      { kind: "text-delta", text: "world" },
      { kind: "tool-result", tool: "Bash", toolUseId: "t1", ok: true, summary: "ran ls" },
      { kind: "turn-done", stopReason: "end_turn", numTurns: 2 },
    ],
    result,
  });
  return (_jobId: string) => fake;
}

describe("agent.run tool", () => {
  it("is registered in V1_TOOLS with name agent.run", () => {
    const tool = findTool("agent.run");
    expect(tool.name).toBe("agent.run");
    expect(tool.autonomy).toBe("local-mutation");
  });

  it("validate rejects a missing task", () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ cwd: "/tmp/work" });
    expect(v.ok).toBe(false);
  });

  it("validate rejects an empty task", () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "   ", cwd: "/tmp/work" });
    expect(v.ok).toBe(false);
  });

  it("validate rejects a missing cwd", () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "build the thing" });
    expect(v.ok).toBe(false);
  });

  it("validate rejects an empty cwd", () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "build the thing", cwd: "" });
    expect(v.ok).toBe(false);
  });

  it("validate accepts a well-formed task + cwd", () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "build the thing", cwd: "/tmp/work" });
    expect(v.ok).toBe(true);
  });

  it("handler drives the governed session to completion via a fake factory (business realm)", async () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "build the thing", cwd: "/tmp/work" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const agentPortFactory = makeFakePortFactory();
    const res = await tool.handler(v.args, makeCtx({ agentPortFactory }));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as { output: string; toolsUsed: string[]; turns: number };
    expect(data.output).toBe("hello world");
    expect(data.toolsUsed).toContain("Bash");
    expect(data.turns).toBe(2);
  });

  it("handler refuses in the personal realm (cloud-walled)", async () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "build the thing", cwd: "/tmp/work" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const agentPortFactory = makeFakePortFactory();
    const res = await tool.handler(v.args, makeCtx({ realm: "personal", agentPortFactory }));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/business|cloud-walled/);
  });

  it("handler fails loud when no agentPortFactory is wired into ctx", async () => {
    const tool = findTool("agent.run");
    const v = tool.validate({ task: "build the thing", cwd: "/tmp/work" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await tool.handler(v.args, makeCtx());
    expect(res.ok).toBe(false);
  });
});
