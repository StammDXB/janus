import { describe, it, expect } from "vitest";
import { findTool, renderToolCatalog } from "../src/kernel/tools/registry.js";
import type { Tool } from "../src/kernel/tools/types.js";

function makeTool(name: string, description: string, autonomy: Tool["autonomy"]): Tool {
  return {
    name,
    description,
    autonomy,
    validate: () => ({ ok: true, args: {} }),
    handler: async () => ({ ok: true, data: null }),
  };
}

const FAKE_TOOLS: Tool[] = [
  makeTool("reminders-list", "List all reminders", "read"),
  makeTool("reminders-create", "Create a reminder", "gated"),
];

describe("renderToolCatalog", () => {
  it("contains both tool names", () => {
    const out = renderToolCatalog(FAKE_TOOLS);
    expect(out).toContain("reminders-list");
    expect(out).toContain("reminders-create");
  });

  it("contains both autonomy labels", () => {
    const out = renderToolCatalog(FAKE_TOOLS);
    expect(out).toContain("read");
    expect(out).toContain("gated");
  });

  it("contains the protocol instruction", () => {
    const out = renderToolCatalog(FAKE_TOOLS);
    expect(out).toContain('{"tool":"<name>","args":{...}}');
    expect(out).toContain("otherwise answer normally");
  });

  it("produces ## Tools heading", () => {
    const out = renderToolCatalog(FAKE_TOOLS);
    expect(out).toContain("## Tools");
  });

  it("works with empty tool list", () => {
    const out = renderToolCatalog([]);
    expect(out).toContain("## Tools");
  });
});

describe("findTool", () => {
  it("finds a tool by name", () => {
    const found = findTool(FAKE_TOOLS, "reminders-list");
    expect(found).toBeDefined();
    expect(found?.name).toBe("reminders-list");
  });

  it("returns undefined for unknown name", () => {
    const found = findTool(FAKE_TOOLS, "nonexistent");
    expect(found).toBeUndefined();
  });
});
