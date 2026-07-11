// engine/test/agent-sdk-engine.test.ts
// TDD: written before sdk-engine.ts exists.
//
// Mocks the entire SDK module (mirrors claude-adapter.test.ts's pattern) so
// this proves sdk-engine.ts's wiring — query() called with the pinned D6
// options + mcpServers + canUseTool, SDK messages mapped to AgentEvents via
// claude-agent.ts's pure mappers, canUseTool delegating to the real
// decideToolUse chokepoint, and stdin "interrupt" reaching session.interrupt()
// — without ever making a real network call.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: vi.fn(),
  createSdkMcpServer: vi.fn((opts: unknown) => ({ __mcpServer: true, opts })),
  tool: vi.fn((name: string, description: string, inputSchema: unknown, handler: unknown) => ({
    name,
    description,
    inputSchema,
    handler,
  })),
}));

import { query, createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { initData } from "../src/cli/init.js";
import { run } from "../src/kernel/agent/sdk-engine.js";
import type { AgentEvent } from "../src/kernel/agent/port.js";
import type { AgentRunnerSpec } from "../src/kernel/agent/runner-spec.js";

const mockQuery = vi.mocked(query);
const mockCreateSdkMcpServer = vi.mocked(createSdkMcpServer);
const mockTool = vi.mocked(tool);

const EMPTY_USAGE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

function successMessage(overrides: Record<string, unknown> = {}) {
  return {
    type: "result",
    subtype: "success",
    result: "x",
    session_id: "s1",
    num_turns: 1,
    stop_reason: "end_turn",
    total_cost_usd: 0,
    usage: EMPTY_USAGE,
    permission_denials: [],
    ...overrides,
  };
}

function makeQuerySession(messages: unknown[]) {
  const interrupt = vi.fn(async () => {});
  async function* gen() {
    for (const m of messages) yield m;
  }
  return Object.assign(gen(), { interrupt });
}

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-sdk-engine-"));
  initData(d);
  return d;
}

function makeSpec(overrides: Partial<AgentRunnerSpec> = {}): AgentRunnerSpec {
  return {
    jobId: "job-1",
    model: "claude-sonnet-5",
    cwd: "/tmp/w",
    writableRoots: [],
    dataRoot: makeScratch(),
    realm: "business",
    task: "task",
    prompt: "hello",
    maxTurns: 50,
    maxBudgetUsd: 5,
    engineModule: "unused",
    keychain: { file: "/tmp/unused-kc.json" },
    ...overrides,
  };
}

describe("agent/sdk-engine.ts — run(spec, emit, onCommand)", () => {
  beforeEach(() => {
    mockQuery.mockReset();
    mockCreateSdkMcpServer.mockClear();
    mockTool.mockClear();
  });

  it("calls query with the pinned D6 options plus mcpServers.janus and a canUseTool function", async () => {
    mockQuery.mockReturnValue(makeQuerySession([successMessage()]) as never);

    const spec = makeSpec();
    await run(spec, () => {}, () => {});

    expect(mockQuery).toHaveBeenCalledOnce();
    const call = mockQuery.mock.calls[0][0] as { prompt: string; options: Record<string, unknown> };
    expect(call.prompt).toBe("hello");
    expect(call.options.sandbox).toMatchObject({ enabled: true, failIfUnavailable: true });
    expect(call.options.settingSources).toEqual([]);
    expect(call.options.mcpServers).toHaveProperty("janus");
    expect(typeof call.options.canUseTool).toBe("function");
  });

  it("maps SDK messages to AgentEvents in order and resolves with toAgentTurnResult's mapping", async () => {
    mockQuery.mockReturnValue(
      makeQuerySession([
        { type: "system", subtype: "init", session_id: "s1", model: "claude-sonnet-5" },
        {
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } },
        },
        successMessage({
          result: "final",
          num_turns: 2,
          total_cost_usd: 0.01,
          usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        }),
      ]) as never,
    );

    const events: AgentEvent[] = [];
    const result = await run(makeSpec(), (e) => events.push(e), () => {});

    expect(events).toEqual([
      { kind: "session-start", sessionId: "s1", model: "claude-sonnet-5" },
      { kind: "text-delta", text: "hi" },
      { kind: "cost", costUSD: 0.01, tokens: 3 },
      { kind: "turn-done", stopReason: "end_turn", numTurns: 2 },
    ]);
    expect(result).toEqual({
      text: "final",
      sessionId: "s1",
      numTurns: 2,
      stopReason: "end_turn",
      costUSD: 0.01,
      permissionDenialCount: 0,
      usage: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
    });
  });

  it("canUseTool denies WebFetch (web-disabled) and emits tool-request then tool-decision", async () => {
    mockQuery.mockReturnValue(makeQuerySession([successMessage()]) as never);

    const events: AgentEvent[] = [];
    await run(makeSpec(), (e) => events.push(e), () => {});

    const call = mockQuery.mock.calls[0][0] as {
      options: { canUseTool: (name: string, input: unknown, opts: unknown) => Promise<unknown> };
    };
    const decision = await call.options.canUseTool("WebFetch", {}, {
      toolUseID: "tu-1",
      signal: new AbortController().signal,
    });
    expect(decision).toEqual({ behavior: "deny", message: expect.stringMatching(/web/i), interrupt: false });

    expect(events).toContainEqual(
      expect.objectContaining({ kind: "tool-request", tool: "WebFetch", toolUseId: "tu-1" }),
    );
    expect(events).toContainEqual(
      expect.objectContaining({ kind: "tool-decision", tool: "WebFetch", decision: "deny" }),
    );
  });

  it("canUseTool allow echoes the tool input back as updatedInput (SDK rejects a bare allow as malformed)", async () => {
    mockQuery.mockReturnValue(makeQuerySession([successMessage()]) as never);

    const events: AgentEvent[] = [];
    await run(makeSpec(), (e) => events.push(e), () => {});

    const call = mockQuery.mock.calls[0][0] as {
      options: { canUseTool: (name: string, input: unknown, opts: unknown) => Promise<unknown> };
    };
    const input = { file_path: "/tmp/w/notes.md", content: "hello" };
    const decision = await call.options.canUseTool("Write", input, {
      toolUseID: "tu-2",
      signal: new AbortController().signal,
    });
    expect(decision).toEqual({ behavior: "allow", updatedInput: input });
  });

  it("wires onCommand('interrupt') to session.interrupt()", async () => {
    const session = makeQuerySession([successMessage()]);
    mockQuery.mockReturnValue(session as never);

    let registered: ((cmd: { cmd: string }) => void) | undefined;
    await run(makeSpec(), () => {}, (h) => {
      registered = h;
    });

    expect(registered).toBeTypeOf("function");
    registered!({ cmd: "interrupt" });
    expect(session.interrupt).toHaveBeenCalledOnce();
  });

  it("bridges V1_TOOLS into the MCP server via createSdkMcpServer + tool()", async () => {
    mockQuery.mockReturnValue(makeQuerySession([successMessage()]) as never);

    await run(makeSpec(), () => {}, () => {});

    expect(mockCreateSdkMcpServer).toHaveBeenCalledOnce();
    const opts = mockCreateSdkMcpServer.mock.calls[0][0] as { name: string; tools: Array<{ name: string }> };
    expect(opts.name).toBe("janus");
    expect(opts.tools.some((t) => t.name === "memory_recall")).toBe(true);
    expect(mockTool).toHaveBeenCalled();
  });
});
