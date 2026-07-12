// engine/src/kernel/tools/loop.ts
// Kernel-controlled governed tool loop.
// Runs repeated LLM → parseToolRequest → dispatchTool cycles until:
//   (a) the model returns prose (no tool block) → returns it, or
//   (b) maxRounds is exhausted → returns graceful budget-exhausted text.
// Never mutates message arrays — always spreads into new arrays.

import type { LLMPort, Message, TaskClass } from "../model/port.js";
import type { Tool, ToolCtx } from "./types.js";
import { parseToolRequest } from "./parse.js";
import { dispatchTool } from "./dispatch.js";

// Appended to the system prompt for the one final, tool-free completion after
// the round budget is spent.
const FINAL_ANSWER_DIRECTIVE =
  "## Tool budget spent\n" +
  "You have used your whole tool budget for this turn: no tool calls remain. " +
  "Answer now, in prose, using ONLY what the tool results above already gave you. " +
  "Do NOT emit another tool call. If the results are not enough to answer fully, " +
  "say what you did find, name what is still missing, and stop.";

export async function runToolLoop(args: {
  llm: LLMPort;
  system: string;
  messages: Message[];
  tools: Tool[];
  ctx: ToolCtx;
  maxRounds?: number;
  task: TaskClass;
  // Fired with the tool's name right before dispatch — the SSE activity
  // feed's only hook into the real governed loop (D3). Optional: the loop
  // behaves identically when omitted.
  onToolCall?: (name: string) => void;
}): Promise<{ text: string; model: string; toolsUsed: string[] }> {
  const { llm, system, tools, ctx, task, onToolCall } = args;
  const maxRounds = args.maxRounds ?? 6;
  let msgs: Message[] = [...args.messages];
  let lastModel = "unknown";
  // The tools actually dispatched this turn. Returned so the caller can persist
  // a marker in the thread — the model's later self-audit otherwise sees a
  // transcript with the tool round-trips elided and wrongly concludes it
  // fabricated the result (it did not).
  const toolsUsed: string[] = [];

  for (let round = 0; round < maxRounds; round++) {
    const res = await llm.complete({ system, messages: msgs, task });
    lastModel = res.model;
    const req = parseToolRequest(res.text);

    // No tool block → prose reply — we're done. Never ship an empty turn:
    // the panel renders the reply verbatim and "" surfaces as "(no reply)".
    if (req === null) {
      const text = res.text.trim() === ""
        ? "(I don't have a reply for that one. Ask me again or rephrase.)"
        : res.text;
      return { text, model: res.model, toolsUsed };
    }

    // Dispatch the tool (governed: unknown/gated/error are all ToolResult values,
    // never thrown) and feed the result back as a user message.
    onToolCall?.(req.tool);
    toolsUsed.push(req.tool);
    const result = await dispatchTool(req, tools, ctx);

    msgs = [
      ...msgs,
      { role: "assistant" as const, content: res.text },
      { role: "user" as const, content: "TOOL_RESULT " + JSON.stringify(result) },
    ];
  }

  // Tool budget exhausted. A research question over a real corpus legitimately
  // spends every round on search/read, so discarding everything gathered and
  // replying "(budget exhausted)" throws the answer away. Spend ONE final
  // completion asking for prose from what we already have. No tool is dispatched
  // from it, so the round cap stays a hard cap on tool use.
  const finalRes = await llm.complete({
    system: `${system}\n\n${FINAL_ANSWER_DIRECTIVE}`,
    messages: msgs,
    task,
  });
  if (parseToolRequest(finalRes.text) === null && finalRes.text.trim() !== "") {
    return { text: finalRes.text, model: finalRes.model, toolsUsed };
  }

  // The model would not stop asking for tools — return gracefully, never throw.
  return {
    text: "(tool budget exhausted — partial: I attempted too many tool steps. Please narrow the request.)",
    model: finalRes.model || lastModel,
    toolsUsed,
  };
}
