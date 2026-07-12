// engine/test/tool-loop-events.test.ts — TDD: onToolCall hook on runToolLoop
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { runToolLoop } from "../src/kernel/tools/loop.js";
import type { LLMPort } from "../src/kernel/model/port.js";
import type { Tool, ToolCtx, ToolResult } from "../src/kernel/tools/types.js";

const NOW = "2026-07-12T00:00:00Z";

function makeDataRoot(): string {
  const dataRoot = mkdtempSync(join(tmpdir(), "janus-tool-loop-events-"));
  initData(dataRoot);
  return dataRoot;
}

function makeCtx(dataRoot: string): ToolCtx {
  return { dataRoot, realm: "business", now: NOW };
}

function makeSpyTool(name: string, result: ToolResult = { ok: true, data: { found: true } }): Tool {
  return {
    name,
    description: "spy tool",
    autonomy: "read",
    validate(_args: unknown) {
      return { ok: true as const, args: {} };
    },
    async handler(_args: unknown, _ctx: ToolCtx): Promise<ToolResult> {
      return result;
    },
  };
}

function toolBlock(toolName: string, args: Record<string, unknown> = {}): string {
  return "```json\n" + JSON.stringify({ tool: toolName, args }) + "\n```";
}

describe("runToolLoop — onToolCall hook", () => {
  it("invokes onToolCall with the tool name before dispatching, then proceeds to prose", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);
    const spyTool = makeSpyTool("corpus_search");

    const replies = [
      toolBlock("corpus_search"), // round 1: tool request
      "Here is what I found.",     // round 2: prose
    ];
    let i = 0;
    const llm: LLMPort = {
      complete: async () => {
        const text = replies[i] ?? "(no more replies)";
        i++;
        return { text, model: "fake" };
      },
    };

    const spy: string[] = [];
    const result = await runToolLoop({
      llm,
      system: "system",
      messages: [{ role: "user", content: "search the corpus" }],
      tools: [spyTool],
      ctx,
      task: "chat",
      onToolCall: (name: string) => { spy.push(name); },
    });

    expect(spy).toEqual(["corpus_search"]);
    expect(result.text).toBe("Here is what I found.");
  });

  it("works fine when onToolCall is omitted", async () => {
    const dataRoot = makeDataRoot();
    const ctx = makeCtx(dataRoot);
    const spyTool = makeSpyTool("corpus_search");

    const replies = [toolBlock("corpus_search"), "Done."];
    let i = 0;
    const llm: LLMPort = {
      complete: async () => {
        const text = replies[i] ?? "(no more replies)";
        i++;
        return { text, model: "fake" };
      },
    };

    const result = await runToolLoop({
      llm,
      system: "system",
      messages: [{ role: "user", content: "search" }],
      tools: [spyTool],
      ctx,
      task: "chat",
    });

    expect(result.text).toBe("Done.");
  });
});
