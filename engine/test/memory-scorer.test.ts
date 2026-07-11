// engine/test/memory-scorer.test.ts
import { describe, it, expect } from "vitest";
import { StubScorer, LlmScorer } from "../src/kernel/memory/scorer.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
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

  describe("anchored integer parse", () => {
    it("rejects a leading non-anchored number inside prose, falls back to 3", async () => {
      expect(
        await new LlmScorer(new FakeAdapter("On a scale of 1 to 10, I'd rate this an 8")).score(inp),
      ).toBe(3);
    });
    it("rejects multi-integer replies, falls back to 3", async () => {
      expect(await new LlmScorer(new FakeAdapter("8 or 9")).score(inp)).toBe(3);
    });
    it("accepts a single anchored integer with leading whitespace", async () => {
      expect(await new LlmScorer(new FakeAdapter("  8")).score(inp)).toBe(8);
    });
    it("accepts a bare two-digit integer", async () => {
      expect(await new LlmScorer(new FakeAdapter("10")).score(inp)).toBe(10);
    });
    it("falls back to 3 when there is no number at all", async () => {
      expect(await new LlmScorer(new FakeAdapter("no number")).score(inp)).toBe(3);
    });
  });

  describe("task class declaration", () => {
    it("declares task: 'score' on the completion request", async () => {
      const fake = new FakeAdapter("8");
      await new LlmScorer(fake).score(inp);
      expect(fake.lastRequest?.task).toBe("score");
    });
  });
});
