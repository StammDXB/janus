// engine/test/panel-open.test.ts
// `janus chat --panel` opens the live panel: resolvePanelUrl prefers the
// daemon-written panel.url, else constructs the loopback URL from the token.
// S3 (control-home migration): resolvePanelUrl(port) is 1-arg — no dataRoot.
import { describe, it, expect } from "vitest";
import { writeFileSync } from "node:fs";
import { resolvePanelUrl, panelUrlPath } from "../src/kernel/panel/token.js";
import { buildProgram } from "../src/cli/janus.js";

describe("resolvePanelUrl", () => {
  it("prefers the daemon-written panel.url when present", () => {
    writeFileSync(panelUrlPath(), "http://127.0.0.1:7777/?token=DAEMONTOKEN\n");
    expect(resolvePanelUrl(9999)).toBe("http://127.0.0.1:7777/?token=DAEMONTOKEN");
  });

  it("constructs a loopback URL from the stable token when panel.url is absent", () => {
    const url = resolvePanelUrl(7777);
    expect(url.startsWith("http://127.0.0.1:7777/?token=")).toBe(true);
    expect(url.length).toBeGreaterThan("http://127.0.0.1:7777/?token=".length + 16);
  });
});

describe("janus chat --panel flag", () => {
  it("registers a --panel option on the chat command", () => {
    const program = buildProgram();
    const chat = program.commands.find((c) => c.name() === "chat");
    expect(chat).toBeDefined();
    const longs = chat!.options.map((o) => o.long);
    expect(longs).toContain("--panel");
  });
});
