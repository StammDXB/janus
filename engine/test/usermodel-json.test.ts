// engine/test/usermodel-json.test.ts
// TDD for Task 3 Part A: shared defensive JSON-array parser
import { describe, it, expect } from "vitest";
import { parseObjectArray } from "../src/kernel/usermodel/json.js";

describe("parseObjectArray", () => {
  it("returns plain objects from a valid JSON array", () => {
    const input = JSON.stringify([
      { need: "Draft report", kind: "report", confidence: 0.8 },
      { need: "Check calendar", kind: "task", confidence: 0.6 },
    ]);
    const result = parseObjectArray(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ need: "Draft report", kind: "report" });
    expect(result[1]).toMatchObject({ need: "Check calendar", kind: "task" });
  });

  it("extracts array from a fenced ```json code block", () => {
    const input = "```json\n[\n  {\"need\": \"Write summary\", \"kind\": \"task\"}\n]\n```";
    const result = parseObjectArray(input);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ need: "Write summary" });
  });

  it("extracts array from prose wrapping a JSON block", () => {
    const input = 'Here are the anticipated needs:\n[{"need":"prep slides","kind":"task","confidence":0.7,"rationale":"upcoming meeting"}]';
    const result = parseObjectArray(input);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ need: "prep slides" });
  });

  it("returns [] for garbage / non-JSON text", () => {
    expect(parseObjectArray("sorry I cannot do that")).toEqual([]);
    expect(parseObjectArray("undefined")).toEqual([]);
    expect(parseObjectArray("null")).toEqual([]);
  });

  it("returns [] for empty string", () => {
    expect(parseObjectArray("")).toEqual([]);
    expect(parseObjectArray("   ")).toEqual([]);
  });

  it("returns [] for a non-array top-level JSON value", () => {
    expect(parseObjectArray('{"need":"x"}')).toEqual([]);
    expect(parseObjectArray('"just a string"')).toEqual([]);
    expect(parseObjectArray("42")).toEqual([]);
  });

  it("filters out non-object elements from the array", () => {
    const input = JSON.stringify([
      { need: "valid object", kind: "task" },
      42,
      "a string",
      null,
      ["nested", "array"],
      { kind: "another object" },
    ]);
    const result = parseObjectArray(input);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ need: "valid object" });
    expect(result[1]).toMatchObject({ kind: "another object" });
  });

  it("returns [] when array contains no objects", () => {
    const input = JSON.stringify([1, "two", null, false, [3]]);
    expect(parseObjectArray(input)).toEqual([]);
  });
});
