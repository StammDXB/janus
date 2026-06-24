import type { Tool, ToolCtx, ToolResult } from "./types.js";
import { findTool } from "./registry.js";
import { appendLedger } from "../control/ledger.js";

/**
 * Governed tool dispatcher — the safety core of tool-calling.
 *
 * Ledger policy (kept simple):
 *   - Unknown-tool attempts are NOT ledgered (we don't record refused lookups
 *     that never reached a real tool; they'd pollute the audit trail with noise).
 *   - Validation failures are NOT ledgered (the tool was found but args were bad;
 *     again, no real dispatch occurred).
 *   - Gated tools are NOT ledgered (autonomy gate blocks before dispatch).
 *   - Actual dispatches (read / local-mutation) ARE ledgered, whether they succeed
 *     or throw, because a handler invocation is an observable system action.
 */
export async function dispatchTool(
  req: { tool: string; args: unknown },
  tools: Tool[],
  ctx: ToolCtx,
): Promise<ToolResult> {
  // Step 1 — find the tool
  const tool = findTool(tools, req.tool);
  if (!tool) {
    return { ok: false, error: `unknown tool: ${req.tool}` };
  }

  // Step 2 — validate args
  const validation = tool.validate(req.args);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  // Step 3 — autonomy gate (safety core)
  // Gated tools require explicit human approval — never auto-execute them.
  if (tool.autonomy === "gated") {
    return {
      ok: false,
      error: `${tool.name} requires your approval (gated) — not auto-executed`,
    };
  }

  // Step 4 — run the handler inside a fail-safe try/catch
  let result: ToolResult;
  try {
    result = await tool.handler(validation.args, ctx);
  } catch (e) {
    result = {
      ok: false,
      error: `${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`,
    };
  }

  // Step 5 — ledger the dispatch (read / local-mutation paths only)
  appendLedger(
    ctx.dataRoot,
    {
      type: "tool-call",
      detail: tool.name,
      autonomyLevel: "AUTO",
      payload: { tool: tool.name, ok: result.ok },
    },
    ctx.now,
  );

  return result;
}
