import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the entire SDK module before importing the adapter.
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: vi.fn(),
}));

import { query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeAdapter, buildPrompt, buildQueryOptions } from "../src/kernel/model/adapters/claude.js";

const mockQuery = vi.mocked(query);

const baseReq = { system: "sys", messages: [{ role: "user" as const, content: "hello" }] };

describe("ClaudeAdapter", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("returns text and model when SDK yields a success result", async () => {
    mockQuery.mockImplementation(async function* () {
      yield { type: "result", subtype: "success", result: "hi" };
    });
    const adapter = new ClaudeAdapter();
    const res = await adapter.complete(baseReq);
    expect(res.text).toBe("hi");
    expect(res.model).toBe("claude-opus-4-8");
  });

  it("maps SDK usage (snake_case) and total_cost_usd onto CompleteResult", async () => {
    mockQuery.mockImplementation(async function* () {
      yield {
        type: "result",
        subtype: "success",
        result: "hi",
        total_cost_usd: 0.0456,
        usage: {
          input_tokens: 12,
          output_tokens: 34,
          cache_read_input_tokens: 5,
          cache_creation_input_tokens: 6,
        },
      };
    });
    const adapter = new ClaudeAdapter();
    const res = await adapter.complete(baseReq);
    expect(res.costUSD).toBe(0.0456);
    expect(res.usage).toEqual({
      inputTokens: 12,
      outputTokens: 34,
      cacheReadInputTokens: 5,
      cacheCreationInputTokens: 6,
    });
  });

  it("throws when no success result is yielded, surfacing the subtype", async () => {
    mockQuery.mockImplementation(async function* () {
      yield { type: "result", subtype: "error_max_turns" };
    });
    const adapter = new ClaudeAdapter();
    await expect(adapter.complete(baseReq)).rejects.toThrow(/error_max_turns/);
  });

  it("calls query as a pure completion: no tools, no ambient settings", async () => {
    mockQuery.mockImplementation(async function* () {
      yield { type: "result", subtype: "success", result: "ok" };
    });
    await new ClaudeAdapter().complete(baseReq);
    const opts = (mockQuery.mock.calls[0][0] as { options: Record<string, unknown> }).options;
    expect(opts.tools).toEqual([]);
    expect(opts.settingSources).toEqual([]);
    expect(opts.maxTurns).toBeGreaterThan(1);
  });
});

describe("buildQueryOptions — advertises no tools to the model context", () => {
  it("removes tools from context via tools:[], not the allowedTools auto-approval knob", () => {
    const opts = buildQueryOptions("claude-opus-4-8");
    expect(opts.tools).toEqual([]);
    expect("allowedTools" in opts).toBe(false);
    expect(opts.maxTurns).toBe(2);
    expect(opts.settingSources).toEqual([]);
  });
});

describe("ClaudeAdapter — JANUS_MODEL env override", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => { delete process.env.JANUS_MODEL; });

  it("uses JANUS_MODEL when set", async () => {
    process.env.JANUS_MODEL = "claude-sonnet-4-6";
    mockQuery.mockImplementation(async function* () {
      yield { type: "result", subtype: "success", result: "ok" };
    });
    const adapter = new ClaudeAdapter();
    const res = await adapter.complete(baseReq);
    expect(res.model).toBe("claude-sonnet-4-6");
  });

  it("falls back to claude-opus-4-8 when JANUS_MODEL is not set", async () => {
    delete process.env.JANUS_MODEL;
    mockQuery.mockImplementation(async function* () {
      yield { type: "result", subtype: "success", result: "ok" };
    });
    const adapter = new ClaudeAdapter();
    const res = await adapter.complete(baseReq);
    expect(res.model).toBe("claude-opus-4-8");
  });
});

describe("buildPrompt — symmetric role labelling", () => {
  it("prefixes user turns with 'User:' and assistant turns with 'Assistant:'", () => {
    const req = {
      system: "sys",
      messages: [
        { role: "user" as const, content: "hello" },
        { role: "assistant" as const, content: "hi there" },
        { role: "user" as const, content: "how are you" },
      ],
    };
    const prompt = buildPrompt(req);
    expect(prompt).toContain("User: hello");
    expect(prompt).toContain("Assistant: hi there");
    expect(prompt).toContain("User: how are you");
  });

  it("both roles are distinguishable — no unprefixed turns in multi-turn history", () => {
    const req = {
      system: "sys",
      messages: [
        { role: "user" as const, content: "first" },
        { role: "assistant" as const, content: "second" },
      ],
    };
    const prompt = buildPrompt(req);
    // Each segment starts with a known prefix — no bare content without label
    const segments = prompt.split("\n\n");
    for (const seg of segments) {
      expect(seg.startsWith("User: ") || seg.startsWith("Assistant: ")).toBe(true);
    }
  });
});
