// engine/src/kernel/tools/agent-tools.ts
// agent.run — Janus's hands from chat: a governed autonomous coding session
// (read/edit files, Bash, spawn subagents) in a scoped working directory, the
// same governed flow `janus do` uses. Business realm only (personal is
// cloud-walled). The security boundary is the GOVERNED agent port
// (killswitch + budget + realm wall + validated cwd + OS sandbox) plus the
// AgentSessionRegistry (1 concurrent, wall-clock timeout, killswitch watcher) —
// NOT the tool-autonomy label. autonomy is "local-mutation" so the chat loop
// dispatches + ledgers it (a "gated" tool would be blocked before dispatch).
import { randomUUID } from "node:crypto";
import type { Tool, ToolCtx, ToolResult } from "./types.js";
import { sharedAgentRegistry } from "../agent/registry.js";

export const agentRunTool: Tool = {
  name: "agent.run",
  description:
    "Run a governed autonomous coding session (read/edit files, run Bash, spawn subagents) in a scoped working directory. Business realm only. Use for real work needing the filesystem or shell — building, editing, running commands — not for answering questions you can answer directly.",
  autonomy: "local-mutation",
  validate(args) {
    if (typeof args !== "object" || args === null) return { ok: false, error: "args must be an object" };
    const { task, cwd } = args as Record<string, unknown>;
    if (typeof task !== "string" || task.trim() === "") return { ok: false, error: "args.task must be a non-empty string" };
    if (typeof cwd !== "string" || cwd.trim() === "") return { ok: false, error: "args.cwd must be a non-empty working directory path" };
    return { ok: true, args: { task, cwd } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    if (!ctx.agentPortFactory) {
      return { ok: false, error: "hands are not wired in this context (no governed agent port available)" };
    }
    if (ctx.realm !== "business") {
      return { ok: false, error: "agent.run runs in the business realm only — the personal realm is cloud-walled" };
    }
    const jobId = `chat-do:${randomUUID()}`;
    try {
      const port = ctx.agentPortFactory(jobId);
      const registry = sharedAgentRegistry(); // process-global cap: refuses a 2nd concurrent session
      const rawHandle = await port.startTurn({ prompt: args.task, task: "task", realm: ctx.realm, cwd: args.cwd });
      const handle = registry.register(jobId, rawHandle);
      let text = "";
      const toolsUsed: string[] = [];
      for await (const ev of handle.events) {
        if (ev.kind === "text-delta") text += ev.text;
        if (ev.kind === "tool-result") toolsUsed.push(ev.tool);
      }
      const result = await handle.done;
      return { ok: true, data: { output: text.trim() || result.text, toolsUsed, turns: result.numTurns } };
    } catch (e) {
      return { ok: false, error: `agent.run failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  },
};

export const AGENT_TOOLS: Tool[] = [agentRunTool];
