// engine/test/tools-loop.test.ts — TDD: written before tools/loop.ts implementation
// Tests: tool round then prose, bounded loop, gated tool continue, history cleanliness.

import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { ChatSession } from "../src/kernel/chat.js";
import { runToolLoop } from "../src/kernel/tools/loop.js";
import type { CompleteRequest, LLMPort } from "../src/kernel/model/port.js";
import type { Tool, ToolCtx, ToolResult } from "../src/kernel/tools/types.js";

const NOW = "2026-06-23T12:00:00Z";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDataRoot(): string {
  const dataRoot = mkdtempSync(join(tmpdir(), "janus-tools-loop-"));
  initData(dataRoot);
  return dataRoot;
}

function makeCtx(dataRoot: string): ToolCtx {
  return { dataRoot, realm: "business", now: NOW };
}

/** Build a scripted LLM that returns a sequence of replies. */
function scriptedLLM(replies: string[]): LLMPort {
  let i = 0;
  return {
    complete: async () => {
      const text = replies[i] ?? "(no more replies)";
      i++;
      return { text, model: "fake" };
    },
  };
}

/** A simple spy tool that records invocation count. */
function makeSpyTool(name: string, result: ToolResult = { ok: true, data: { found: true } }): Tool & { calls: number } {
  const tool = {
    name,
    description: "spy tool",
    autonomy: "read" as const,
    calls: 0,
    validate(_args: unknown) {
      return { ok: true as const, args: {} };
    },
    async handler(_args: unknown, _ctx: ToolCtx): Promise<ToolResult> {
      tool.calls++;
      return result;
    },
  };
  return tool;
}

/** Fenced JSON tool block for use in scripted replies. */
function toolBlock(toolName: string, args: Record<string, unknown> = {}): string {
  return "```json\n" + JSON.stringify({ tool: toolName, args }) + "\n```";
}

// ---------------------------------------------------------------------------
// Test 1: Tool round then prose
// ---------------------------------------------------------------------------

describe("runToolLoop — tool round then prose", () => {
  it("calls tool handler once, then returns the prose reply", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);
    const spy = makeSpyTool("capabilities.list");

    const replies = [
      toolBlock("capabilities.list"),   // round 1: tool request
      "Here is what I found.",           // round 2: prose
    ];

    const result = await runToolLoop({
      llm: scriptedLLM(replies),
      system: "system",
      messages: [{ role: "user", content: "what can you do?" }],
      tools: [spy],
      ctx,
      task: "chat",
    });

    expect(spy.calls).toBe(1);
    expect(result.text).toBe("Here is what I found.");
  });
});

// ---------------------------------------------------------------------------
// Test 2: Bounded loop — always-tool adapter is capped at maxRounds
// ---------------------------------------------------------------------------

describe("runToolLoop — bounded loop", () => {
  it("stops at maxRounds and returns graceful budget-exhausted text", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);
    const spy = makeSpyTool("capabilities.list");

    // LLM always returns a tool request — never resolves to prose
    const alwaysTool: LLMPort = {
      complete: async () => ({ text: toolBlock("capabilities.list"), model: "fake" }),
    };

    const maxRounds = 6;
    const result = await runToolLoop({
      llm: alwaysTool,
      system: "system",
      messages: [{ role: "user", content: "loop forever" }],
      tools: [spy],
      ctx,
      maxRounds,
      task: "chat",
    });

    // Must not run infinitely — exactly maxRounds tool calls
    expect(spy.calls).toBe(maxRounds);
    // Must return graceful text, not throw
    expect(result.text).toContain("tool budget exhausted");
    expect(result.model).toBe("fake");
  });

  // A research question over a real corpus legitimately spends every round on
  // search/read. Answering "(tool budget exhausted)" throws away everything the
  // tools just gathered — the loop must ask for a final answer from what it has.
  it("asks for a final prose answer from gathered results when rounds run out", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);
    const spy = makeSpyTool("capabilities.list");

    const maxRounds = 6;
    const systems: string[] = [];
    let call = 0;
    const toolsThenAnswer: LLMPort = {
      complete: async (req) => {
        systems.push(req.system ?? "");
        call++;
        return call <= maxRounds
          ? { text: toolBlock("capabilities.list"), model: "fake" }
          : { text: "Dinner pricing is AED 700 per guest (nara.md:12).", model: "fake" };
      },
    };

    const result = await runToolLoop({
      llm: toolsThenAnswer,
      system: "system",
      messages: [{ role: "user", content: "what is the pricing" }],
      tools: [spy],
      ctx,
      maxRounds,
      task: "chat",
    });

    expect(result.text).toContain("AED 700");
    expect(result.text).not.toContain("tool budget exhausted");
    // The tool budget is still hard-capped: the final call gets NO tool dispatch.
    expect(spy.calls).toBe(maxRounds);
    // And that final call must be told it has no tools left.
    expect(systems[systems.length - 1]).toContain("no tool calls remain");
  });
});

// ---------------------------------------------------------------------------
// Test 3: Gated tool continue — error fed back, loop continues to prose
// ---------------------------------------------------------------------------

describe("runToolLoop — gated tool continue", () => {
  it("feeds tool error result back and continues to prose on round 2", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);

    // A tool that returns an error result (simulates gated/refused)
    const errorTool = makeSpyTool("capabilities.list", { ok: false, error: "requires your approval (gated)" });

    const replies = [
      toolBlock("capabilities.list"),   // round 1: tool request → error result fed back
      "Sorry, that tool needs approval.",  // round 2: prose after seeing error
    ];

    const result = await runToolLoop({
      llm: scriptedLLM(replies),
      system: "system",
      messages: [{ role: "user", content: "list capabilities" }],
      tools: [errorTool],
      ctx,
      task: "chat",
    });

    expect(errorTool.calls).toBe(1);
    expect(result.text).toBe("Sorry, that tool needs approval.");
  });
});

// ---------------------------------------------------------------------------
// Test 4: History cleanliness — ChatSession only stores user + final assistant
// ---------------------------------------------------------------------------

describe("ChatSession — history cleanliness with tool loop", () => {
  it("history has exactly 2 new entries after one tool round + prose", async () => {
    const dataRoot = makeDataRoot();
    const spy = makeSpyTool("capabilities.list");

    const replies = [
      toolBlock("capabilities.list"),   // round 1: tool request
      "Here is what I found.",           // round 2: prose
    ];

    const session = new ChatSession({
      dataRoot,
      realm: "business",
      llm: scriptedLLM(replies),
    });

    const historyBefore = session.getHistory().length;
    const res = await session.send("what can you do?", NOW);

    const historyAfter = session.getHistory().length;
    const newEntries = historyAfter - historyBefore;

    // Only 2 new entries: user message + final assistant reply
    // NOT 4 (which would happen if intermediate tool round-trips were stored)
    expect(newEntries).toBe(2);
    expect(res.reply).toBe("Here is what I found.");

    // Verify the entries are user then assistant
    const h = session.getHistory();
    expect(h[h.length - 2].role).toBe("user");
    expect(h[h.length - 2].content).toBe("what can you do?");
    expect(h[h.length - 1].role).toBe("assistant");
    expect(h[h.length - 1].content).toBe("Here is what I found.");
  });
});

// ---------------------------------------------------------------------------
// Test 5: Never ships an empty turn — empty prose becomes a clear fallback
// ---------------------------------------------------------------------------

describe("runToolLoop — never ships an empty turn", () => {
  it("returns a clear non-empty fallback when the model replies with empty text", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);

    const result = await runToolLoop({
      llm: scriptedLLM(["", ""]), // model returns empty prose (no tool block)
      system: "system",
      messages: [{ role: "user", content: "hi" }],
      tools: [],
      ctx,
      task: "chat",
    });

    // The panel renders the reply verbatim; "" would surface as "(no reply)".
    expect(result.text.trim().length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Test 6: Task class propagates onto the wire for BOTH the round call and the
// final-answer call (T7). Drive with an adapter that always emits a tool
// block so the loop is forced through maxRounds into the final-answer path.
// ---------------------------------------------------------------------------

describe("runToolLoop — task class propagation", () => {
  it("puts the caller's task on every completion, including the final-answer call", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);
    const spy = makeSpyTool("capabilities.list");

    const captured: CompleteRequest[] = [];
    const alwaysTool: LLMPort = {
      complete: async (req: CompleteRequest) => {
        captured.push({ ...req, messages: [...req.messages] });
        return { text: toolBlock("capabilities.list"), model: "fake" };
      },
    };

    const maxRounds = 3;
    await runToolLoop({
      llm: alwaysTool,
      system: "system",
      messages: [{ role: "user", content: "loop forever" }],
      tools: [spy],
      ctx,
      maxRounds,
      task: "chat",
    });

    // maxRounds round calls + 1 final-answer call = maxRounds + 1 completions.
    expect(captured).toHaveLength(maxRounds + 1);
    for (const req of captured) {
      expect(req.task).toBe("chat");
    }
  });
});
