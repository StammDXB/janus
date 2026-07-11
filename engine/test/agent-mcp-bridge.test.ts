// engine/test/agent-mcp-bridge.test.ts
// TDD: written before agent/mcp-bridge.ts exists.
//
// Proves the MCP bridge is a thin, generic pass-through onto dispatchTool:
// gating, error-wrapping and the memory.remember secret floor are preserved
// with zero duplication at the bridge layer.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { initData } from "../src/cli/init.js";
import { buildJanusMcpToolSpecs } from "../src/kernel/agent/mcp-bridge.js";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { Tool, ToolCtx } from "../src/kernel/tools/types.js";

const NOW = "2026-07-12T00:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-mcp-bridge-"));
  initData(d);
  return d;
}

function makeCtx(dataRoot: string, llm?: ToolCtx["llm"]): ToolCtx {
  return { dataRoot, realm: "business", now: NOW, llm };
}

describe("agent/mcp-bridge: buildJanusMcpToolSpecs", () => {
  it("returns one spec per tool, names dot-mapped to underscore, no dots remain", () => {
    const specs = buildJanusMcpToolSpecs(V1_TOOLS);
    expect(specs).toHaveLength(V1_TOOLS.length);
    expect(specs.some((s) => s.name === "memory_recall")).toBe(true);
    expect(specs.every((s) => !s.name.includes("."))).toBe(true);
  });

  it("never runs a gated tool's handler — bridge returns isError:true 'requires your approval'", async () => {
    let called = false;
    const gatedFixture: Tool = {
      name: "fixture.gated",
      description: "test-only gated fixture",
      autonomy: "gated",
      validate: (args) => ({ ok: true, args }),
      handler: async () => {
        called = true;
        return { ok: true, data: { ran: true } };
      },
    };
    const specs = buildJanusMcpToolSpecs([gatedFixture]);
    const spec = specs.find((s) => s.name === "fixture_gated")!;
    const dataRoot = makeScratch();
    const result = await spec.handler({}, makeCtx(dataRoot));

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("requires your approval");
    expect(called).toBe(false);
  });

  it("bridged memory.recall happy path returns isError:false with the dispatch result JSON", async () => {
    const dataRoot = makeScratch();
    const specs = buildJanusMcpToolSpecs(V1_TOOLS);
    const spec = specs.find((s) => s.name === "memory_recall")!;
    const result = await spec.handler({ query: "espresso" }, makeCtx(dataRoot));

    expect(result.isError).toBe(false);
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.ok).toBe(true);
    expect(parsed.data).toHaveProperty("core");
    expect(parsed.data).toHaveProperty("relevant");
  });

  it("bridged memory_remember with a secret-bearing body is refused by rememberMemory's gate", async () => {
    const dataRoot = makeScratch();
    const specs = buildJanusMcpToolSpecs(V1_TOOLS);
    const spec = specs.find((s) => s.name === "memory_remember")!;
    // FakeAdapter would score importance if ever called — the secret check in
    // gateMemoryWrite trips before scoring, so this proves the floor holds
    // even with a live model in ctx.
    const ctx = makeCtx(dataRoot, new FakeAdapter("8"));
    const result = await spec.handler({ body: "here is my key sk-ant-abcdef0123456789" }, ctx);

    // dispatchTool's own ToolResult.ok stays true (the handler didn't throw);
    // the secret floor surfaces as data.written === false with a reason that
    // names the refusal — that is the observable proof the floor held.
    const parsed = JSON.parse(result.content[0].text);
    expect(parsed.ok).toBe(true);
    expect(parsed.data.written).toBe(false);
    expect(parsed.data.reason).toMatch(/secret/i);
  });
});
