import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { initData } from "../src/cli/init.js";
import { buildProgram } from "../src/cli/janus.js";
import { addEntry } from "../src/kernel/usermodel/model.js";

let dataRoot: string;
const NOW = "2026-01-15T10:00:00.000Z";

beforeEach(() => {
  dataRoot = mkdtempSync(join(tmpdir(), "janus-cli-usermodel-"));
  initData(dataRoot);
});

afterEach(() => {
  rmSync(dataRoot, { recursive: true, force: true });
});

describe("janus user-model show", () => {
  it("shows seeded entry text in output", async () => {
    // Seed a user-model entry
    addEntry(dataRoot, "business", {
      section: "pattern",
      text: "Lucas prefers async-first communication",
      confidence: 0.8,
      provenance: "observed",
    }, NOW);

    // Capture console output
    const lines: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };

    try {
      await buildProgram().parseAsync(
        ["node", "janus", "user-model", "show", "--realm", "business", "--data", dataRoot],
      );
    } finally {
      console.log = origLog;
    }

    const output = lines.join("\n");
    expect(output).toContain("Lucas prefers async-first communication");
    expect(output).toContain("pattern");
  });

  it("prints empty message when no entries", async () => {
    const lines: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };

    try {
      await buildProgram().parseAsync(
        ["node", "janus", "user-model", "show", "--realm", "business", "--data", dataRoot],
      );
    } finally {
      console.log = origLog;
    }

    expect(lines.join("\n")).toContain("(no user-model entries yet)");
  });
});
