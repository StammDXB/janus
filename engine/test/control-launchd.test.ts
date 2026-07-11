import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import {
  renderLaunchdPlist, installLaunchdJob, uninstallLaunchdJob, launchdPlistPath,
  launchdLabel, scheduleLaunchdProgram, renderPanelLauncherScript, type LaunchctlRunner,
} from "../src/kernel/control/launchd.js";

class FakeLaunchctl implements LaunchctlRunner {
  public loaded: string[] = [];
  public unloaded: string[] = [];
  load(p: string) { this.loaded = [...this.loaded, p]; }
  unload(p: string) { this.unloaded = [...this.unloaded, p]; }
}

function tmpHome() { return mkdtempSync(join(tmpdir(), "janus-home-")); }

describe("launchd", () => {
  it("scheduleLaunchdProgram points at compiled .js entry, never .ts", () => {
    const { tsxPath, cliPath } = scheduleLaunchdProgram("/repo");
    // The launchd job must run the COMPILED CLI — Node cannot execute .ts without a loader
    expect(cliPath).toMatch(/engine\/dist\/cli\/janus\.js$/);
    expect(cliPath).not.toMatch(/\.ts$/);
    expect(tsxPath).toBe(process.execPath);
  });

  it("renders a plist with the label, schedule run args, and the calendar interval", () => {
    const plist = renderLaunchdPlist({ jobId: "nightly-reflect", tsxPath: "/usr/bin/tsx",
      cliPath: "/repo/engine/src/cli/janus.ts", dataRoot: "/repo/data", hour: 3, minute: 0 });
    expect(plist).toContain(launchdLabel("nightly-reflect"));
    expect(plist).toContain("schedule");
    expect(plist).toContain("run");
    expect(plist).toContain("nightly-reflect");
    expect(plist).toContain("<key>Hour</key>");
    expect(plist).toContain("<integer>3</integer>");
  });

  it("install writes the plist + calls load; uninstall unloads (revert) then removes the file", () => {
    const home = tmpHome();
    try {
      const runner = new FakeLaunchctl();
      const plist = "<?xml version=\"1.0\"?><plist></plist>";
      const p = installLaunchdJob({ runner, home, jobId: "nightly-reflect", plist });
      expect(existsSync(p)).toBe(true);
      expect(readFileSync(p, "utf8")).toBe(plist);
      expect(runner.loaded).toEqual([p]);

      uninstallLaunchdJob({ runner, home, jobId: "nightly-reflect" });
      expect(runner.unloaded).toEqual([launchdPlistPath(home, "nightly-reflect")]);
      expect(existsSync(p)).toBe(false);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  it("renderPanelLauncherScript resolves node at fire time, not install time", () => {
    const sh = renderPanelLauncherScript({
      cliPath: "/repo/engine/dist/cli/janus.js", dataRoot: "/d", port: 7777,
    });
    expect(sh).toContain("sort -V | tail -1");
    expect(sh).toContain('exec "$NODE"');
    expect(sh).toContain("/repo/engine/dist/cli/janus.js");
    expect(sh).toContain("panel serve --port 7777");
    expect(sh).toContain('--data "/d"');
  });
});
