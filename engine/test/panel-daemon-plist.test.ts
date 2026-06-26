// engine/test/panel-daemon-plist.test.ts
// TDD: a supervised (KeepAlive) launchd daemon plist for the always-on panel server.
import { describe, it, expect } from "vitest";
import { renderPanelDaemonPlist } from "../src/kernel/control/launchd.js";

describe("renderPanelDaemonPlist", () => {
  const plist = renderPanelDaemonPlist({
    execPath: "/usr/bin/node",
    cliPath: "/Users/x/janus/engine/dist/cli/janus.js",
    dataRoot: "/Users/x/janus/data",
    port: 7777,
  });

  it("labels the agent com.janus.panel", () => {
    expect(plist).toContain("<string>com.janus.panel</string>");
  });

  it("invokes `panel serve` on the given port and data root", () => {
    expect(plist).toContain("<string>panel</string>");
    expect(plist).toContain("<string>serve</string>");
    expect(plist).toContain("<string>--port</string>");
    expect(plist).toContain("<string>7777</string>");
    expect(plist).toContain("<string>--data</string>");
    expect(plist).toContain("<string>/Users/x/janus/data</string>");
  });

  it("is a supervised daemon: RunAtLoad + KeepAlive true", () => {
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
  });

  it("is a daemon, not a cron job (no StartCalendarInterval)", () => {
    expect(plist).not.toContain("StartCalendarInterval");
  });

  it("is valid plist XML", () => {
    expect(plist.startsWith('<?xml version="1.0"')).toBe(true);
    expect(plist).toContain("</plist>");
  });
});
