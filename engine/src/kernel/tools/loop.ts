// engine/src/kernel/tools/loop.ts
// Kernel-controlled governed tool loop.
// Runs repeated LLM → parseToolRequest → dispatchTool cycles until:
//   (a) the model returns prose (no tool block) → returns it, or
//   (b) maxRounds is exhausted → returns graceful budget-exhausted text.
// Never mutates message arrays — always spreads into new arrays.

import type { LLMPort, Message } from "../model/port.js";
import type { Tool, ToolCtx } from "./types.js";
import { parseToolRequest } from "./parse.js";
import { dispatchTool } from "./dispatch.js";

export async function runToolLoop(args: {
  llm: LLMPort;
  system: string;
  messages: Message[];
  tools: Tool[];
  ctx: ToolCtx;
  maxRounds?: number;
}): Promise<{ text: string; model: string }> {
  const { llm, system, tools, ctx } = args;
  const maxRounds = args.maxRounds ?? 6;
  let msgs: Message[] = [...args.messages];
  let lastModel = "unknown";

  for (let round = 0; round < maxRounds; round++) {
    const res = await llm.complete({ system, messages: msgs });
    lastModel = res.model;
    const req = parseToolRequest(res.text);

    // No tool block → prose reply — we're done. Never ship an empty turn:
    // the panel renders the reply verbatim and "" surfaces as "(no reply)".
    if (req === null) {
      const text = res.text.trim() === ""
        ? "(I don't have a reply for that one. Ask me again or rephrase.)"
        : res.text;
      return { text, model: res.model };
    }

    // Dispatch the tool (governed: unknown/gated/error are all ToolResult values,
    // never thrown) and feed the result back as a user message.
    const result = await dispatchTool(req, tools, ctx);

    msgs = [
      ...msgs,
      { role: "assistant" as const, content: res.text },
      { role: "user" as const, content: "TOOL_RESULT " + JSON.stringify(result) },
    ];
  }

  // Budget exhausted — return gracefully, never throw.
  return {
    text: "(tool budget exhausted — partial: I attempted too many tool steps. Please narrow the request.)",
    model: lastModel,
  };
}
