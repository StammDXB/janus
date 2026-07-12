// engine/test/cli-web.test.ts
// S7 T5 — `janus web enable|disable|allow|list`. Drives the commander program
// (pattern from cli-do.test.ts / cli-corpus.test.ts): `web allow <domain>`
// writes web-allowlist.json under the (test-isolated) control home; `web
// enable`/`web disable` toggle webEnabled in config.json; `web list` prints
// the domains and the enabled state. No network, no model call — these
// commands only read/write control-plane JSON files.
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { initData } from "../src/cli/init.js";
import { loadWebAllowlist } from "../src/kernel/web/allowlist.js";
import { loadControlConfig } from "../src/kernel/control/config.js";

async function run(args: string[]): Promise<string> {
  const out: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { out.push(String(m)); });
  try {
    await buildProgram().parseAsync(["node", "janus", ...args]);
  } finally {
    spy.mockRestore();
  }
  return out.join("\n");
}

describe("janus web enable|disable|allow|list", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-cli-web-"));
    initData(dir);
  });

  it("registers the web command group", () => {
    const program = buildProgram();
    const names = program.commands.map((c) => c.name());
    expect(names).toContain("web");
    const web = program.commands.find((c) => c.name() === "web");
    expect(web!.commands.map((c) => c.name()).sort()).toEqual(["allow", "disable", "enable", "list"]);
  });

  it("web allow <domain> persists to web-allowlist.json", async () => {
    const out = await run(["web", "allow", "docs.example.com", "--data", dir]);
    expect(out).toContain("docs.example.com");
    expect(loadWebAllowlist().allow).toEqual(["docs.example.com"]);
  });

  it("web allow is additive across calls and de-duplicates", async () => {
    await run(["web", "allow", "docs.example.com", "--data", dir]);
    await run(["web", "allow", "*.docs.example.com", "--data", dir]);
    await run(["web", "allow", "docs.example.com", "--data", dir]);
    expect(loadWebAllowlist().allow.sort()).toEqual(["*.docs.example.com", "docs.example.com"]);
  });

  it("web enable sets webEnabled:true; web disable sets it back to false", async () => {
    expect(loadControlConfig().webEnabled).toBe(false);
    await run(["web", "enable", "--data", dir]);
    expect(loadControlConfig().webEnabled).toBe(true);
    await run(["web", "disable", "--data", dir]);
    expect(loadControlConfig().webEnabled).toBe(false);
  });

  it("web list prints the domains and the enabled state", async () => {
    await run(["web", "allow", "docs.example.com", "--data", dir]);
    await run(["web", "enable", "--data", dir]);
    const out = await run(["web", "list", "--data", dir]);
    expect(out).toContain("docs.example.com");
    expect(out).toMatch(/enabled/i);
  });

  it("web list reports disabled with no domains when nothing configured", async () => {
    const out = await run(["web", "list", "--data", dir]);
    expect(out).toMatch(/disabled/i);
    expect(out).toMatch(/no domains|none/i);
  });
});
