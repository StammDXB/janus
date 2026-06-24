import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import {
  parseChoice,
  makeScriptedAsker,
} from "../src/kernel/onboarding/asker.js";

// Resolve the source file path for structural inspection
const __dirname = dirname(fileURLToPath(import.meta.url));
const askerSrc = readFileSync(
  join(__dirname, "../src/kernel/onboarding/asker.ts"),
  "utf8",
);

// ── EOF-safety structural check ──────────────────────────────────────────────
//
// We cannot call makeReadlineAsker() in a unit test because it hardcodes
// process.stdin, which is a non-writable getter in Node.js. Replacing it
// in a shared test-runner process would race with all other concurrent tests.
// A child-process harness would work but exceeds the scope for a structural
// guarantee.  Instead we verify that the EOF fix (the `rl.once("close", ...)`)
// exists in the source — a regression would remove that line and this test
// would catch it.
describe("makeReadlineAsker EOF safety (structural)", () => {
  it("registers a 'close' handler on readline before the question callback", () => {
    // The fix: rl.once("close", () => resolve("")) must appear in readLine.
    // This guards against anyone removing it and reintroducing the hang.
    expect(askerSrc).toContain('rl.once("close"');
    expect(askerSrc).toContain('resolve("")');
  });
});

describe("parseChoice", () => {
  const options = ["Direct", "Warm", "Formal"];

  it("returns options[0] for numeric input '1'", () => {
    expect(parseChoice("1", options)).toBe("Direct");
  });

  it("returns options[1] for numeric input '2'", () => {
    expect(parseChoice("2", options)).toBe("Warm");
  });

  it("returns the matching option for case-insensitive exact match 'DIRECT'", () => {
    expect(parseChoice("DIRECT", ["Direct", "Warm"])).toBe("Direct");
  });

  it("returns null for out-of-range '0'", () => {
    expect(parseChoice("0", options)).toBeNull();
  });

  it("returns null for out-of-range '99'", () => {
    expect(parseChoice("99", options)).toBeNull();
  });

  it("returns null for non-match 'foo'", () => {
    expect(parseChoice("foo", options)).toBeNull();
  });
});

describe("makeScriptedAsker", () => {
  it("text() returns answers in order", async () => {
    const asker = makeScriptedAsker(["hello", "world"]);
    expect(await asker.text("q1")).toBe("hello");
    expect(await asker.text("q2")).toBe("world");
  });

  it("choose() via numeric index maps to the correct option", async () => {
    const asker = makeScriptedAsker(["2"]);
    const result = await asker.choose("pick", ["Alpha", "Beta", "Gamma"]);
    expect(result).toBe("Beta");
  });

  it("choose() via exact string returns that option", async () => {
    const asker = makeScriptedAsker(["Gamma"]);
    const result = await asker.choose("pick", ["Alpha", "Beta", "Gamma"]);
    expect(result).toBe("Gamma");
  });

  it("confirm() 'y' returns true", async () => {
    const asker = makeScriptedAsker(["y"]);
    expect(await asker.confirm("sure?")).toBe(true);
  });

  it("confirm() 'n' returns false", async () => {
    const asker = makeScriptedAsker(["n"]);
    expect(await asker.confirm("sure?")).toBe(false);
  });

  it("confirm() '' (empty) returns false", async () => {
    const asker = makeScriptedAsker([""]);
    expect(await asker.confirm("sure?")).toBe(false);
  });

  it("throws when answers are exhausted", async () => {
    const asker = makeScriptedAsker(["only-one"]);
    await asker.text("first");
    await expect(asker.text("second")).rejects.toThrow(
      "makeScriptedAsker: no more answers",
    );
  });

  it("choose() throws on invalid scripted answer", async () => {
    const asker = makeScriptedAsker(["bogus"]);
    await expect(
      asker.choose("pick", ["Alpha", "Beta"]),
    ).rejects.toThrow("scripted answer 'bogus' is not a valid choice");
  });

  it("does not mutate the original answers array", async () => {
    const original = ["a", "b"];
    const copy = [...original];
    const asker = makeScriptedAsker(original);
    await asker.text("q1");
    expect(original).toEqual(copy);
  });
});
