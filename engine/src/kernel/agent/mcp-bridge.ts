// engine/src/kernel/agent/mcp-bridge.ts
// Bridges V1_TOOLS (kernel/tools) to MCP tool specs the agent runner can wrap
// with the SDK's tool()/createSdkMcpServer(). Pure spec builder — NO SDK
// import here, so the provider SDK stays quarantined to adapters/. Every
// handler body is exactly dispatchTool(...), so validation, the
// autonomy:"gated" refusal, error wrapping, the memory.remember secret floor,
// and tool-call ledgering are all preserved with zero duplication.

import type { Tool, ToolCtx, ToolResult } from "../tools/types.js";
import { dispatchTool } from "../tools/dispatch.js";

export interface McpContent {
  type: "text";
  text: string;
}

export interface McpCallToolResult {
  content: McpContent[];
  isError: boolean;
}

export interface McpToolSpec {
  name: string;
  description: string;
  handler: (args: unknown, ctx: ToolCtx) => Promise<McpCallToolResult>;
}

function toCallToolResult(result: ToolResult): McpCallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    isError: !result.ok,
  };
}

/**
 * Maps every entry in `tools` to an MCP tool spec named `originalName` with
 * dots replaced by underscores (MCP tool names can't contain dots — this is
 * how e.g. `memory.recall` surfaces to the model as `mcp__janus__memory_recall`
 * once the runner wraps it). The bridged handler never calls `tool.handler`
 * directly — it always goes through `dispatchTool`, so the gate is enforced
 * at the same chokepoint the chat/run loop already uses.
 */
export function buildJanusMcpToolSpecs(tools: Tool[]): McpToolSpec[] {
  return tools.map((tool) => ({
    name: tool.name.replace(/\./g, "_"),
    description: tool.description,
    handler: async (args: unknown, ctx: ToolCtx): Promise<McpCallToolResult> => {
      const result = await dispatchTool({ tool: tool.name, args }, tools, ctx);
      return toCallToolResult(result);
    },
  }));
}
