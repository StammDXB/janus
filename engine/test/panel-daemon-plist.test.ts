// engine/test/panel-daemon-plist.test.ts
// TDD: a supervised (KeepAlive) launchd daemon plist for the always-on panel server.
// S3 (control-home migration): the daemon's own logs live under the control
// home (daemonLogBase()), independent of any dataRoot — no dataRoot arg.
import { describe, it, expect, beforeEach } from "vitest";
import { renderPanelDaemonPlist } from "../src/kernel/control/launchd.js";
import { daemonLogBase } from "../src/kernel/control/paths.js";

describe("renderPanelDaemonPlist", () => {
  // Computed fresh per test (inside beforeEach, not at describe-collection time)
  // because daemonLogBase() reads JANUS_CONTROL_HOME, which the global test
  // setup repoints to a new tmpdir before each test runs.
  let plist: string;
  beforeEach(() => {
    plist = renderPanelDaemonPlist({
      launcherPath: "/Users/x/janus/data/control/panel.launcher.sh",
    });
  });

  it("labels the agent com.janus.panel", () => {
    expect(plist).toContain("<string>com.janus.panel</string>");
  });

  it("execs the launcher script via /bin/sh, not an nvm-pinned node path", () => {
    expect(plist).toContain("<string>/bin/sh</string>");
    expect(plist).toContain("<string>/Users/x/janus/data/control/panel.launcher.sh</string>");
    expect(plist).not.toContain(".nvm");
  });

  it("writes StandardOut/ErrPath under the control home, not <dataRoot>/control", () => {
    expect(plist).toContain(`<string>${daemonLogBase()}.out.log</string>`);
    expect(plist).toContain(`<string>${daemonLogBase()}.err.log</string>`);
    expect(plist).not.toContain("/Users/x/janus/data/control/panel.daemon");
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
