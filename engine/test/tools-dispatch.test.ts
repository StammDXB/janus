import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dispatchTool } from "../src/kernel/tools/dispatch.js";
import { readLedger } from "../src/kernel/control/ledger.js";
import type { Tool, ToolCtx } from "../src/kernel/tools/types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCtx(dataRoot: string): ToolCtx {
  return {
    dataRoot,
    realm: { name: "personal", dataRoot } as any,
    now: "2026-06-24T00:00:00Z",
  };
}

function makeReadTool(name: string, handlerSpy: ReturnType<typeof vi.fn>): Tool {
  return {
    name,
    description: "test read tool",
    autonomy: "read",
    validate: (args) => ({ ok: true, args }),
    handler: handlerSpy,
  };
}

function makeGatedTool(name: string, handlerSpy: ReturnType<typeof vi.fn>): Tool {
  return {
    name,
    description: "test gated tool",
    autonomy: "gated",
    validate: (args) => ({ ok: true, args }),
    handler: handlerSpy,
  };
}

function makeValidateFailTool(name: string, handlerSpy: ReturnType<typeof vi.fn>): Tool {
  return {
    name,
    description: "tool that always fails validation",
    autonomy: "read",
    validate: (_args) => ({ ok: false, error: "args.value is required" }),
    handler: handlerSpy,
  };
}

function makeThrowingTool(name: string): Tool {
  return {
    name,
    description: "tool whose handler throws",
    autonomy: "read",
    validate: (args) => ({ ok: true, args }),
    handler: async () => { throw new Error("handler exploded"); },
  };
}

// ---------------------------------------------------------------------------
// Tests — the governance truth-table
// ---------------------------------------------------------------------------

describe("dispatchTool", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-dispatch-"));
  });

  it("unknown tool returns {ok:false} mentioning 'unknown tool'; no handler called", async () => {
    const spy = vi.fn();
    const tools = [makeReadTool("known-tool", spy)];
    const ctx = makeCtx(dir);

    const result = await dispatchTool({ tool: "not-a-tool", args: {} }, tools, ctx);

    expect(result.ok).toBe(false);
    expect((result as { ok: false; error: string }).error).toMatch(/unknown tool/i);
    expect(spy).not.toHaveBeenCalled();
  });

  it("validation failure returns {ok:false} with validation error; handler NOT called", async () => {
    const spy = vi.fn();
    const tools = [makeValidateFailTool("validate-fail", spy)];
    const ctx = makeCtx(dir);

    const result = await dispatchTool({ tool: "validate-fail", args: {} }, tools, ctx);

    expect(result.ok).toBe(false);
    expect((result as { ok: false; error: string }).error).toBe("args.value is required");
    expect(spy).not.toHaveBeenCalled();
  });

  it("gated tool returns {ok:false} mentioning gated/approval; handler spy NOT called", async () => {
    const spy = vi.fn();
    const tools = [makeGatedTool("gated-action", spy)];
    const ctx = makeCtx(dir);

    const result = await dispatchTool({ tool: "gated-action", args: {} }, tools, ctx);

    expect(result.ok).toBe(false);
    const err = (result as { ok: false; error: string }).error;
    // Must mention either 'gated' or 'approval'
    expect(err.toLowerCase()).toMatch(/gated|approval/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("handler that throws returns {ok:false} mentioning the tool name; does not re-throw", async () => {
    const tools = [makeThrowingTool("explosive-tool")];
    const ctx = makeCtx(dir);

    // Must not throw — must be graceful
    const result = await dispatchTool({ tool: "explosive-tool", args: {} }, tools, ctx);

    expect(result.ok).toBe(false);
    const err = (result as { ok: false; error: string }).error;
    expect(err).toContain("explosive-tool");
  });

  it("read tool happy path: handler called once, result returned, ledger entry appended", async () => {
    const spy = vi.fn().mockResolvedValue({ ok: true, data: { count: 3 } });
    const tools = [makeReadTool("list-things", spy)];
    const ctx = makeCtx(dir);

    const result = await dispatchTool({ tool: "list-things", args: { filter: "all" } }, tools, ctx);

    // Result passthrough
    expect(result).toEqual({ ok: true, data: { count: 3 } });
    // Handler called exactly once
    expect(spy).toHaveBeenCalledTimes(1);
    // Ledger has one tool-call entry
    const entries = readLedger(dir);
    expect(entries).toHaveLength(1);
    expect(entries[0].type).toBe("tool-call");
    expect(entries[0].detail).toBe("list-things");
  });
});
