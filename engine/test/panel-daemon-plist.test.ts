// engine/test/panel-daemon-plist.test.ts
// TDD: a supervised (KeepAlive) launchd daemon plist for the always-on panel server.
import { describe, it, expect } from "vitest";
import { renderPanelDaemonPlist } from "../src/kernel/control/launchd.js";

describe("renderPanelDaemonPlist", () => {
  const plist = renderPanelDaemonPlist({
    launcherPath: "/Users/x/janus/data/control/panel.launcher.sh",
    dataRoot: "/Users/x/janus/data",
  });

  it("labels the agent com.janus.panel", () => {
    expect(plist).toContain("<string>com.janus.panel</string>");
  });

  it("execs the launcher script via /bin/sh, not an nvm-pinned node path", () => {
    expect(plist).toContain("<string>/bin/sh</string>");
    expect(plist).toContain("<string>/Users/x/janus/data/control/panel.launcher.sh</string>");
    expect(plist).not.toContain(".nvm");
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
