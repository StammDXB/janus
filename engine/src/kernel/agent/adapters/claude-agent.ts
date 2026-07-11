// Provider zone: shapes here mirror @anthropic-ai/claude-agent-sdk's query()
// options and message types, but this file makes no SDK import and calls no
// SDK function — it is pure data-in/data-out (D6/T4). The runner engine
// (T5) is the only place that calls query(); it takes this module's output
// and attaches the per-session mcpServers + canUseTool before doing so.
import { join } from "node:path";
import { repoRoot } from "../../../config/paths.js";
import { ALLOWED_BUILTIN_TOOLS } from "../../control/agent-guard.js";
import { controlHome } from "../../control/paths.js";
import type { AgentEvent, AgentTurnResult } from "../port.js";
import type { TokenUsage } from "../../model/port.js";

export interface BuildAgentQueryOptionsArgs {
  model: string;
  cwd: string;
  writableRoots: string[];
  system?: string;
  maxTurns: number;
  maxBudgetUsd: number;
  resume?: string;
}

export interface AgentQueryOptions {
  model: string;
  cwd: string;
  systemPrompt?: string;
  settingSources: [];
  tools: string[];
  disallowedTools: string[];
  maxTurns: number;
  maxBudgetUsd: number;
  includePartialMessages: true;
  permissionMode: "default";
  sandbox: {
    enabled: true;
    failIfUnavailable: true;
    allowUnsandboxedCommands: false;
    autoAllowBashIfSandboxed: false;
    network: { allowedDomains: string[]; deniedDomains: string[] };
    filesystem: {
      allowWrite: string[];
      denyWrite: string[];
      denyRead: string[];
    };
  };
  resume?: string;
}

/**
 * Builds the frozen, fail-closed sandbox query options (D6). Pure — takes no
 * action, calls no SDK function. `systemPrompt` and `resume` are omitted
 * entirely (not set to `undefined`) when not supplied, so the returned
 * object's own-key set is exactly what the golden test pins.
 */
export function buildAgentQueryOptions(args: BuildAgentQueryOptionsArgs): AgentQueryOptions {
  const options: AgentQueryOptions = {
    model: args.model,
    cwd: args.cwd,
    settingSources: [],
    tools: [...ALLOWED_BUILTIN_TOOLS],
    disallowedTools: ["WebFetch", "WebSearch"],
    maxTurns: args.maxTurns,
    maxBudgetUsd: args.maxBudgetUsd,
    includePartialMessages: true,
    permissionMode: "default",
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      autoAllowBashIfSandboxed: false,
      network: { allowedDomains: [], deniedDomains: ["*"] },
      filesystem: {
        allowWrite: [args.cwd, ...args.writableRoots],
        denyWrite: [controlHome(), join(repoRoot(), "engine")],
        denyRead: [controlHome()],
      },
    },
  };
  return {
    ...options,
    ...(args.system !== undefined ? { systemPrompt: args.system } : {}),
    ...(args.resume !== undefined ? { resume: args.resume } : {}),
  };
}

// --- Message mapping ---------------------------------------------------
// Structural shapes for just the SDK message fields this mapper reads.
// Deliberately narrower than the SDK's full SDKMessage union — this file
// imports no SDK types, so drift in unrelated SDK fields cannot break it.

interface SdkInitMessage {
  type: "system";
  subtype: "init";
  session_id: string;
  model: string;
}

interface SdkTextDelta {
  type: "text_delta";
  text: string;
}

interface SdkContentBlockDeltaEvent {
  type: "content_block_delta";
  delta: SdkTextDelta | { type: string; [key: string]: unknown };
}

interface SdkStreamEventMessage {
  type: "stream_event";
  event: SdkContentBlockDeltaEvent | { type: string; [key: string]: unknown };
}

interface SdkUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

interface SdkPermissionDenial {
  tool_name: string;
  tool_use_id: string;
  tool_input: Record<string, unknown>;
}

export interface SdkResultSuccessMessage {
  type: "result";
  subtype: "success";
  result: string;
  session_id: string;
  num_turns: number;
  stop_reason: string | null;
  total_cost_usd: number;
  usage: SdkUsage;
  permission_denials: SdkPermissionDenial[];
}

interface SdkOtherResultMessage {
  type: "result";
  subtype: Exclude<string, "success">;
  [key: string]: unknown;
}

export type SdkMessageLike =
  | SdkInitMessage
  | SdkStreamEventMessage
  | SdkResultSuccessMessage
  | SdkOtherResultMessage
  | { type: string; [key: string]: unknown };

function mapUsage(usage: SdkUsage): TokenUsage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadInputTokens: usage.cache_read_input_tokens,
    cacheCreationInputTokens: usage.cache_creation_input_tokens,
  };
}

function sumTokens(usage: SdkUsage): number {
  return (
    usage.input_tokens +
    usage.output_tokens +
    usage.cache_read_input_tokens +
    usage.cache_creation_input_tokens
  );
}

function isInitMessage(msg: SdkMessageLike): msg is SdkInitMessage {
  return msg.type === "system" && (msg as { subtype?: unknown }).subtype === "init";
}

function isStreamEventMessage(msg: SdkMessageLike): msg is SdkStreamEventMessage {
  return msg.type === "stream_event";
}

function isResultSuccessMessage(msg: SdkMessageLike): msg is SdkResultSuccessMessage {
  return msg.type === "result" && (msg as { subtype?: unknown }).subtype === "success";
}

/**
 * Maps one SDK message to zero or more AgentEvents (D3's mapping table).
 * Pure — the runner calls this per message and forwards the resulting
 * events over the ndjson IPC channel. Unrecognized or non-text-delta
 * messages map to no events.
 */
export function mapSdkMessage(msg: SdkMessageLike): AgentEvent[] {
  if (isInitMessage(msg)) {
    return [{ kind: "session-start", sessionId: msg.session_id, model: msg.model }];
  }

  if (isStreamEventMessage(msg)) {
    const event = msg.event;
    if (
      event.type === "content_block_delta" &&
      "delta" in event &&
      (event as SdkContentBlockDeltaEvent).delta?.type === "text_delta"
    ) {
      const delta = (event as SdkContentBlockDeltaEvent).delta as SdkTextDelta;
      return [{ kind: "text-delta", text: delta.text }];
    }
    return [];
  }

  if (isResultSuccessMessage(msg)) {
    return [
      { kind: "cost", costUSD: msg.total_cost_usd, tokens: sumTokens(msg.usage) },
      { kind: "turn-done", stopReason: msg.stop_reason ?? "unknown", numTurns: msg.num_turns },
    ];
  }

  return [];
}

/**
 * Converts a successful SDK result message into the port-level
 * AgentTurnResult (D3). Pure — the runner calls this once per turn to
 * resolve `AgentTurnHandle.done`.
 */
export function toAgentTurnResult(msg: SdkResultSuccessMessage): AgentTurnResult {
  return {
    text: msg.result,
    usage: mapUsage(msg.usage),
    costUSD: msg.total_cost_usd,
    stopReason: msg.stop_reason ?? "unknown",
    sessionId: msg.session_id,
    numTurns: msg.num_turns,
    permissionDenialCount: msg.permission_denials.length,
  };
}
