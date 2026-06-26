// engine/test/cli-panel-commands.test.ts
import { describe, it, expect } from "vitest";
import { buildProgram } from "../src/cli/janus.js";

describe("janus panel command group", () => {
  it("registers render, propose, apply, serve, install, and uninstall subcommands", () => {
    const program = buildProgram();
    const panel = program.commands.find((c) => c.name() === "panel");
    expect(panel).toBeDefined();
    const subs = panel!.commands.map((c) => c.name()).sort();
    expect(subs).toEqual(["apply", "install", "propose", "render", "serve", "uninstall"]);
  });
  it("panel propose requires --layout and --realm", () => {
    const program = buildProgram();
    const panel = program.commands.find((c) => c.name() === "panel")!;
    const propose = panel.commands.find((c) => c.name() === "propose")!;
    const required = propose.options.filter((o) => o.mandatory).map((o) => o.long).sort();
    expect(required).toEqual(["--layout", "--realm"]);
  });
});
