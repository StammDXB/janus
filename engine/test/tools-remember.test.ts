// engine/test/tools-remember.test.ts
// TDD: written before memory.remember exists in V1_TOOLS.
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";

const NOW = "2026-07-11T00:00:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-remember-"));
  initData(d);
  return d;
}

describe("memory.remember tool", () => {
  it("is registered with local-mutation autonomy and stores a fact the model rates important", async () => {
    const dataRoot = makeScratch();
    const tool = V1_TOOLS.find((t) => t.name === "memory.remember")!;
    expect(tool).toBeDefined();
    expect(tool.autonomy).toBe("local-mutation");

    const v = tool.validate({ body: "Lucas prefers espresso" });
    expect(v.ok).toBe(true);

    const ctx: ToolCtx = { dataRoot, realm: "business", now: NOW, llm: new FakeAdapter("8") };
    const r = await tool.handler((v as any).args, ctx);
    expect(r.ok).toBe(true);
    expect((r as any).data.written).toBe(true);
  });

  it("fails loud when no model is available in context", async () => {
    const dataRoot = makeScratch();
    const tool = V1_TOOLS.find((t) => t.name === "memory.remember")!;
    const v = tool.validate({ body: "x" });
    expect(v.ok).toBe(true);

    const ctx: ToolCtx = { dataRoot, realm: "business", now: NOW };
    const r = await tool.handler((v as any).args, ctx);
    expect(r.ok).toBe(false);
  });

  it("rejects an empty body at validation", () => {
    const tool = V1_TOOLS.find((t) => t.name === "memory.remember")!;
    const v = tool.validate({ body: "" });
    expect(v.ok).toBe(false);
  });
});
