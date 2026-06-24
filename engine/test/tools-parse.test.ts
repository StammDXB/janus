import { describe, it, expect } from "vitest";
import { parseToolRequest } from "../src/kernel/tools/parse.js";

describe("parseToolRequest", () => {
  it("parses a valid fenced json block", () => {
    const text = 'Here is my answer.\n```json\n{"tool":"reminders-list","args":{"limit":5}}\n```';
    const result = parseToolRequest(text);
    expect(result).not.toBeNull();
    expect(result?.tool).toBe("reminders-list");
    expect(result?.args).toEqual({ limit: 5 });
  });

  it("returns null for prose with no fenced block", () => {
    const result = parseToolRequest("Just a normal answer with no JSON.");
    expect(result).toBeNull();
  });

  it("returns null for malformed JSON block (no throw)", () => {
    const text = "```json\n{broken json\n```";
    expect(() => parseToolRequest(text)).not.toThrow();
    expect(parseToolRequest(text)).toBeNull();
  });

  it("returns null for a valid JSON block without a string tool field", () => {
    const text = '```json\n{"action":"list","args":{}}\n```';
    expect(parseToolRequest(text)).toBeNull();
  });

  it("returns last block when two blocks are present", () => {
    const text = [
      "First attempt:",
      "```json",
      '{"tool":"first-tool","args":{}}',
      "```",
      "Second attempt:",
      "```json",
      '{"tool":"second-tool","args":{"x":1}}',
      "```",
    ].join("\n");
    const result = parseToolRequest(text);
    expect(result?.tool).toBe("second-tool");
    expect(result?.args).toEqual({ x: 1 });
  });

  it("defaults args to {} when block has tool but no args", () => {
    const text = '```json\n{"tool":"reminders-list"}\n```';
    const result = parseToolRequest(text);
    expect(result).not.toBeNull();
    expect(result?.tool).toBe("reminders-list");
    expect(result?.args).toEqual({});
  });

  it("skips a malformed block and falls back to null if no valid block exists", () => {
    const text = "```json\n{oops\n```";
    expect(parseToolRequest(text)).toBeNull();
  });

  it("returns null when tool field is not a string", () => {
    const text = '```json\n{"tool":42,"args":{}}\n```';
    expect(parseToolRequest(text)).toBeNull();
  });
});
