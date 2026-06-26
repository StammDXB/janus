// engine/test/panel-open.test.ts
// `janus chat --panel` opens the live panel: resolvePanelUrl prefers the
// daemon-written panel.url, else constructs the loopback URL from the token.
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { resolvePanelUrl, panelUrlPath } from "../src/kernel/panel/token.js";
import { buildProgram } from "../src/cli/janus.js";

describe("resolvePanelUrl", () => {
  it("prefers the daemon-written panel.url when present", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-url-"));
    try {
      initData(d);
      writeFileSync(panelUrlPath(d), "http://127.0.0.1:7777/?token=DAEMONTOKEN\n");
      expect(resolvePanelUrl(d, 9999)).toBe("http://127.0.0.1:7777/?token=DAEMONTOKEN");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("constructs a loopback URL from the stable token when panel.url is absent", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-url-construct-"));
    try {
      initData(d);
      const url = resolvePanelUrl(d, 7777);
      expect(url.startsWith("http://127.0.0.1:7777/?token=")).toBe(true);
      expect(url.length).toBeGreaterThan("http://127.0.0.1:7777/?token=".length + 16);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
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
