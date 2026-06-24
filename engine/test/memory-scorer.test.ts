// engine/test/memory-scorer.test.ts
import { describe, it, expect } from "vitest";
import { StubScorer, LlmScorer } from "../src/kernel/memory/scorer.js";
import type { LLMPort } from "../src/kernel/model/port.js";

const port = (reply: string): LLMPort => ({ complete: async () => ({ text: reply, model: "fake" }) });
const inp = { body: "x", mtype: "semantic" as const, provenance: "user" as const, realm: "business" as const };

describe("scorer", () => {
  it("StubScorer returns its fixed value", async () => {
    expect(await new StubScorer(8).score(inp)).toBe(8);
  });
  it("LlmScorer parses and clamps the model's number", async () => {
    expect(await new LlmScorer(port("9")).score(inp)).toBe(9);
    expect(await new LlmScorer(port("99")).score(inp)).toBe(10);
  });
  it("LlmScorer falls back to 3 on unparseable reply (no throw)", async () => {
    expect(await new LlmScorer(port("nonsense")).score(inp)).toBe(3);
  });
});
