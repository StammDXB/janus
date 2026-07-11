import { describe, it, expect } from "vitest";
import { join } from "node:path";
import {
  buildAgentQueryOptions,
  mapSdkMessage,
  toAgentTurnResult,
} from "../src/kernel/agent/adapters/claude-agent.js";
import { ALLOWED_BUILTIN_TOOLS } from "../src/kernel/control/agent-guard.js";
import { controlHome } from "../src/kernel/control/paths.js";
import { repoRoot } from "../src/config/paths.js";

describe("buildAgentQueryOptions — pinned fail-closed sandbox golden object", () => {
  it("matches the exact D6 golden object for a no-system, no-resume, no-writableRoots turn", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });

    expect(opts).toEqual({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      settingSources: [],
      tools: [...ALLOWED_BUILTIN_TOOLS],
      disallowedTools: ["WebFetch", "WebSearch"],
      maxTurns: 50,
      maxBudgetUsd: 5,
      includePartialMessages: true,
      permissionMode: "default",
      sandbox: {
        enabled: true,
        failIfUnavailable: true,
        allowUnsandboxedCommands: false,
        autoAllowBashIfSandboxed: false,
        network: { allowedDomains: [], deniedDomains: ["*"] },
        filesystem: {
          allowWrite: ["/tmp/w"],
          denyWrite: [controlHome(), join(repoRoot(), "engine")],
          denyRead: [controlHome()],
        },
      },
    });
  });

  it("pins sandbox.enabled/failIfUnavailable/allowUnsandboxedCommands/autoAllowBashIfSandboxed exactly", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect(opts.sandbox?.enabled).toBe(true);
    expect(opts.sandbox?.failIfUnavailable).toBe(true);
    expect(opts.sandbox?.allowUnsandboxedCommands).toBe(false);
    expect(opts.sandbox?.autoAllowBashIfSandboxed).toBe(false);
  });

  it("never advertises WebFetch/WebSearch in tools, and blocks both via disallowedTools", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect(opts.tools).not.toContain("WebFetch");
    expect(opts.tools).not.toContain("WebSearch");
    expect(opts.disallowedTools).toEqual(["WebFetch", "WebSearch"]);
  });

  it("denies write+read of controlHome() and denies write of the engine repo dir", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect(opts.sandbox?.filesystem?.denyWrite).toContain(controlHome());
    expect(opts.sandbox?.filesystem?.denyRead).toContain(controlHome());
    expect(opts.sandbox?.filesystem?.denyWrite).toContain(join(repoRoot(), "engine"));
  });

  it("includes extra writableRoots in sandbox.filesystem.allowWrite alongside cwd", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: ["/tmp/extra"],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect(opts.sandbox?.filesystem?.allowWrite).toEqual(["/tmp/w", "/tmp/extra"]);
  });

  it("omits systemPrompt entirely when system is undefined", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect("systemPrompt" in opts).toBe(false);
  });

  it("carries systemPrompt through verbatim when system is provided", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      system: "You are Janus.",
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect(opts.systemPrompt).toBe("You are Janus.");
  });

  it("omits resume entirely when not provided, includes it verbatim when provided", () => {
    const noResume = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect("resume" in noResume).toBe(false);

    const withResume = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
      resume: "session-abc",
    });
    expect(withResume.resume).toBe("session-abc");
  });

  it("permissionMode is 'default' — canUseTool is the sole decider, never bypassPermissions/acceptEdits", () => {
    const opts = buildAgentQueryOptions({
      model: "claude-sonnet-5",
      cwd: "/tmp/w",
      writableRoots: [],
      maxTurns: 50,
      maxBudgetUsd: 5,
    });
    expect(opts.permissionMode).toBe("default");
  });
});

describe("mapSdkMessage — SDK message -> AgentEvent[] mapping", () => {
  it("system/init -> single session-start event carrying sessionId and model", () => {
    const events = mapSdkMessage({
      type: "system",
      subtype: "init",
      session_id: "sess-1",
      model: "claude-sonnet-5",
    });
    expect(events).toEqual([{ kind: "session-start", sessionId: "sess-1", model: "claude-sonnet-5" }]);
  });

  it("stream_event text delta -> single text-delta event", () => {
    const events = mapSdkMessage({
      type: "stream_event",
      event: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "hi" },
      },
    });
    expect(events).toEqual([{ kind: "text-delta", text: "hi" }]);
  });

  it("stream_event non-text delta (e.g. input_json_delta) -> no events", () => {
    const events = mapSdkMessage({
      type: "stream_event",
      event: {
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: "{}" },
      },
    });
    expect(events).toEqual([]);
  });

  it("result/success -> [cost, turn-done] in that order", () => {
    const events = mapSdkMessage({
      type: "result",
      subtype: "success",
      result: "done text",
      session_id: "sess-1",
      num_turns: 3,
      stop_reason: "end_turn",
      total_cost_usd: 0.0123,
      usage: {
        input_tokens: 10,
        output_tokens: 20,
        cache_read_input_tokens: 1,
        cache_creation_input_tokens: 2,
      },
      permission_denials: [],
    });
    expect(events).toEqual([
      { kind: "cost", costUSD: 0.0123, tokens: 33 },
      { kind: "turn-done", stopReason: "end_turn", numTurns: 3 },
    ]);
  });

  it("result/error_* subtype -> no events (not a success turn-done)", () => {
    const events = mapSdkMessage({ type: "result", subtype: "error_max_turns" });
    expect(events).toEqual([]);
  });

  it("unrecognized message type -> no events", () => {
    const events = mapSdkMessage({ type: "assistant" });
    expect(events).toEqual([]);
  });
});

describe("toAgentTurnResult — SDKResultSuccess -> AgentTurnResult", () => {
  it("carries num_turns, total_cost_usd, usage, permission_denials.length, session_id, stop_reason", () => {
    const result = toAgentTurnResult({
      type: "result",
      subtype: "success",
      result: "final answer",
      session_id: "sess-42",
      num_turns: 7,
      stop_reason: "end_turn",
      total_cost_usd: 1.5,
      usage: {
        input_tokens: 100,
        output_tokens: 200,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      permission_denials: [
        { tool_name: "WebFetch", tool_use_id: "t1", tool_input: {} },
        { tool_name: "Write", tool_use_id: "t2", tool_input: {} },
      ],
    });

    expect(result).toEqual({
      text: "final answer",
      sessionId: "sess-42",
      numTurns: 7,
      stopReason: "end_turn",
      costUSD: 1.5,
      permissionDenialCount: 2,
      usage: {
        inputTokens: 100,
        outputTokens: 200,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
      },
    });
  });

  it("defaults stop_reason to 'unknown' when the SDK yields null", () => {
    const result = toAgentTurnResult({
      type: "result",
      subtype: "success",
      result: "x",
      session_id: "s",
      num_turns: 1,
      stop_reason: null,
      total_cost_usd: 0,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      permission_denials: [],
    });
    expect(result.stopReason).toBe("unknown");
  });

  it("permissionDenialCount is 0 when permission_denials is empty", () => {
    const result = toAgentTurnResult({
      type: "result",
      subtype: "success",
      result: "x",
      session_id: "s",
      num_turns: 1,
      stop_reason: "end_turn",
      total_cost_usd: 0,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      permission_denials: [],
    });
    expect(result.permissionDenialCount).toBe(0);
  });
});
