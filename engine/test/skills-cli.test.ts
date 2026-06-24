import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { initData } from "../src/cli/init.js";

describe("BC2 skill CLI (deterministic subcommands)", () => {
  let dir: string;
  let out: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-skillcli-")); initData(dir);
    out = []; vi.spyOn(console, "log").mockImplementation((m: unknown) => { out.push(String(m)); });
  });

  it("new → list → search round-trips an ephemeral skill", async () => {
    await buildProgram().parseAsync(["node", "janus", "skill", "new", "fmt-list",
      "--realm", "business", "--desc", "format a bullet list", "--body", "Sort then bullet.", "--data", dir]);
    await buildProgram().parseAsync(["node", "janus", "skill", "list",
      "--realm", "business", "--tier", "ephemeral", "--data", dir]);
    expect(out.join("\n")).toContain("fmt-list");
    out.length = 0;
    await buildProgram().parseAsync(["node", "janus", "skill", "search", "bullet", "list",
      "--realm", "business", "--data", dir]);
    expect(out.join("\n")).toContain("fmt-list");
  });
});
