// engine/src/kernel/agent/sdk-engine.ts
//
// Provider zone (D2/D5/D6): the REAL agent engine — the default
// spec.engineModule the runner dynamically imports in production. Only this
// file and adapters/claude-agent.ts import the SDK. It builds the
// per-session MCP server (bridged V1_TOOLS, D5), wires canUseTool to the
// governed decideToolUse chokepoint (D4), calls the real query(), and maps
// SDK messages onto AgentEvents via claude-agent.ts's pure mappers.
//
// KNOWN LIMITATION (documented rather than silently shipped, in the spirit
// of the plan's own "known risks" notes): the SDK's tool() helper requires a
// fixed Zod *raw shape*; an empty shape strips every property Zod doesn't
// know about (verified locally: `z.object({}).safeParse({q:1})` => `{}`).
// Building a correct, non-duplicative per-tool shape for each of V1_TOOLS
// would re-derive each tool's own validate() logic here — exactly the
// duplication D5 exists to avoid — and cannot be verified this wave (web +
// real SDK sessions are denied). PASSTHROUGH_SHAPE is the least-bad
// placeholder until a live (non-fixture) session can confirm how the SDK's
// transport actually validates inbound tool-call args against inputSchema —
// the first item for whichever wave runs a real `janus do` session (T11).
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import type { CanUseTool, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { buildGuardedPort } from "../../cli/janus.js";
import { decideToolUse, type AgentGuardCtx } from "../control/agent-guard.js";
import { loadControlConfig } from "../control/config.js";
import { V1_TOOLS } from "../tools/handlers.js";
import type { ToolCtx } from "../tools/types.js";
import {
  buildAgentQueryOptions,
  mapSdkMessage,
  toAgentTurnResult,
  type SdkMessageLike,
  type SdkResultSuccessMessage,
} from "./adapters/claude-agent.js";
import { buildJanusMcpToolSpecs } from "./mcp-bridge.js";
import type { AgentEvent, AgentTurnResult } from "./port.js";
import type { AgentRunnerSpec, EmitFn, OnCommandFn } from "./runner-spec.js";

const PASSTHROUGH_SHAPE = {};

function buildCanUseTool(ctx: AgentGuardCtx, emit: EmitFn): CanUseTool {
  return async (toolName, input, options): Promise<PermissionResult> => {
    emit({
      kind: "tool-request",
      tool: toolName,
      toolUseId: options.toolUseID,
      inputSummary: JSON.stringify(input).slice(0, 200),
    });

    const decision = decideToolUse(toolName, input, ctx);

    emit({
      kind: "tool-decision",
      tool: toolName,
      toolUseId: options.toolUseID,
      decision: decision.behavior,
      reason: decision.behavior === "deny" ? decision.message : "allowed",
    });

    if (decision.behavior === "deny") {
      return { behavior: "deny", message: decision.message, interrupt: decision.interrupt };
    }
    // The SDK permission protocol requires an allow response to echo the tool
    // input back as updatedInput; a bare {behavior:"allow"} is rejected as a
    // malformed permission request for write-capable tools (Write/Edit/Bash).
    return { behavior: "allow", updatedInput: input as Record<string, unknown> };
  };
}

function buildMcpServer(toolCtx: ToolCtx): ReturnType<typeof createSdkMcpServer> {
  const specs = buildJanusMcpToolSpecs(V1_TOOLS);
  const tools = specs.map((spec) =>
    tool(spec.name, spec.description, PASSTHROUGH_SHAPE, async (args): Promise<CallToolResult> => {
      const result = await spec.handler(args, toolCtx);
      return result as unknown as CallToolResult;
    }),
  );
  return createSdkMcpServer({ name: "janus", version: "1.0.0", tools });
}

function buildToolCtx(spec: AgentRunnerSpec): ToolCtx {
  return {
    dataRoot: spec.dataRoot,
    realm: spec.realm,
    now: new Date().toISOString(),
    llm: buildGuardedPort(spec.dataRoot, () => spec.realm, spec.jobId),
  };
}

function buildGuardCtx(spec: AgentRunnerSpec): AgentGuardCtx {
  return {
    jobId: spec.jobId,
    realm: spec.realm,
    cwd: spec.cwd,
    writableRoots: spec.writableRoots,
    budget: loadControlConfig().budget,
    clock: () => new Date().toISOString(),
    counter: { toolCalls: 0 },
    mode: spec.mode,
  };
}

export async function run(
  spec: AgentRunnerSpec,
  emit: EmitFn,
  onCommand: OnCommandFn,
): Promise<AgentTurnResult> {
  const mcpServer = buildMcpServer(buildToolCtx(spec));
  const queryOptions = buildAgentQueryOptions({
    model: spec.model,
    cwd: spec.cwd,
    writableRoots: spec.writableRoots,
    system: spec.system,
    maxTurns: spec.maxTurns,
    maxBudgetUsd: spec.maxBudgetUsd,
    resume: spec.resumeSessionId,
  });

  const session = query({
    prompt: spec.prompt,
    options: {
      ...queryOptions,
      mcpServers: { janus: mcpServer },
      canUseTool: buildCanUseTool(buildGuardCtx(spec), emit),
    },
  });

  onCommand((cmd) => {
    if (cmd.cmd === "interrupt") void session.interrupt();
  });

  let finalResult: AgentTurnResult | undefined;
  for await (const message of session) {
    const msg = message as SdkMessageLike;
    for (const event of mapSdkMessage(msg) as AgentEvent[]) emit(event);
    if (msg.type === "result" && (msg as { subtype?: unknown }).subtype === "success") {
      finalResult = toAgentTurnResult(msg as SdkResultSuccessMessage);
    }
  }

  if (!finalResult) {
    throw new Error("sdk-engine: session ended without a success result");
  }
  return finalResult;
}
