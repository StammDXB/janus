import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { bootSummary, buildProgram } from "../src/cli/janus.js";

describe("janus boot", () => {
  let dataRoot: string;
  beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-")); initData(dataRoot); });

  it("bootSummary reports identity + realms", () => {
    const s = bootSummary(dataRoot);
    expect(s).toContain("Janus");
    expect(s).toContain("business");
    expect(s).toContain("personal");
  });
});

describe("janus CLI command groups", () => {
  it("registers the integration and schedule command groups", () => {
    const program = buildProgram();
    const names = program.commands.map((c) => c.name());
    expect(names).toContain("integration");
    expect(names).toContain("schedule");
    const integration = program.commands.find((c) => c.name() === "integration")!;
    expect(integration.commands.map((c) => c.name())).toEqual(
      expect.arrayContaining(["list", "show", "activate", "install", "revoke"]),
    );
    const schedule = program.commands.find((c) => c.name() === "schedule")!;
    expect(schedule.commands.map((c) => c.name())).toEqual(
      expect.arrayContaining(["list", "show", "register", "run", "install", "uninstall", "delete"]),
    );
  });
});
