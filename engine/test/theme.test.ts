// janus/engine/test/theme.test.ts
import { describe, it, expect } from "vitest";
import { makeTheme, colorEnabled } from "../src/cli/theme.js";

const ESC = "\x1b[";

describe("makeTheme(enabled)", () => {
  it("wraps text in ANSI codes when enabled and resets", () => {
    const t = makeTheme(true);
    const out = t.prompt("Your role?");
    expect(out).toContain("Your role?");
    expect(out).toContain(ESC);
    expect(out.endsWith("\x1b[0m")).toBe(true);
  });

  it("returns plain text (no ANSI) when disabled", () => {
    const t = makeTheme(false);
    expect(t.prompt("Your role?")).toBe("Your role?");
    expect(t.answer("ok")).toBe("ok");
    expect(t.success("done")).toBe("done");
    expect(t.dim("x")).toBe("x");
    expect(t.heading("h")).toBe("h");
    expect(t.warn("w")).toBe("w");
    expect(t.brand("b")).toBe("b");
  });

  it("uses DIFFERENT colors for prompt vs answer (so questions and answers are visually distinct)", () => {
    const t = makeTheme(true);
    expect(t.prompt("q")).not.toBe(t.answer("q"));
  });

  it("banner is multi-line wordmark art with the tagline, and carries no ANSI when disabled", () => {
    const plain = makeTheme(false).banner();
    expect(plain.split("\n").length).toBeGreaterThanOrEqual(5); // block-art wordmark rows
    expect(plain).toContain("Your own AI");
    expect(plain).not.toContain(ESC);
  });

  it("banner is colored when enabled", () => {
    expect(makeTheme(true).banner()).toContain(ESC);
  });
});

describe("colorEnabled(env, isTTY)", () => {
  it("is false when NO_COLOR is set (the NO_COLOR standard), even on a TTY", () => {
    expect(colorEnabled({ NO_COLOR: "1" }, true)).toBe(false);
  });
  it("is true when FORCE_COLOR is set, even without a TTY", () => {
    expect(colorEnabled({ FORCE_COLOR: "1" }, false)).toBe(true);
  });
  it("is true on a TTY with no NO_COLOR", () => {
    expect(colorEnabled({}, true)).toBe(true);
  });
  it("is false when not a TTY (piped/redirected output stays clean)", () => {
    expect(colorEnabled({}, false)).toBe(false);
  });
  it("NO_COLOR takes precedence over FORCE_COLOR", () => {
    expect(colorEnabled({ NO_COLOR: "1", FORCE_COLOR: "1" }, true)).toBe(false);
  });
});
