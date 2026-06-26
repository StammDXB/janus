import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Returns the compiled-JS program/entry for a launchd ProgramArguments array.
// Using the compiled .js means launchd fires `node dist/cli/janus.js` — no tsx
// loader or PATH dependency at fire time. repoRoot is the absolute repo root.
export function scheduleLaunchdProgram(repoRoot: string): { tsxPath: string; cliPath: string } {
  return { tsxPath: process.execPath, cliPath: join(repoRoot, "engine", "dist", "cli", "janus.js") };
}

// Injectable seam over `launchctl`. unload is fail-safe (an already-unloaded agent
// is not an error) so uninstall (the revert) always cleans up.
export interface LaunchctlRunner {
  load(plistPath: string): void;
  unload(plistPath: string): void;
}

export class RealLaunchctl implements LaunchctlRunner {
  load(plistPath: string): void {
    execFileSync("launchctl", ["load", plistPath]);
  }
  unload(plistPath: string): void {
    try { execFileSync("launchctl", ["unload", plistPath]); } catch { /* fail-safe: already unloaded */ }
  }
}

export const LAUNCHD_LABEL_PREFIX = "com.janus.";

export function launchdLabel(jobId: string): string {
  return `${LAUNCHD_LABEL_PREFIX}${jobId}`;
}

export function launchdPlistPath(home: string, jobId: string): string {
  return join(home, "Library", "LaunchAgents", `${launchdLabel(jobId)}.plist`);
}

// Pure renderer. ProgramArguments invoke: <tsx> <cli> schedule run <jobId> --data <dataRoot>.
export function renderLaunchdPlist(args: {
  jobId: string; tsxPath: string; cliPath: string; dataRoot: string; hour: number; minute: number;
}): string {
  const argv = [args.tsxPath, args.cliPath, "schedule", "run", args.jobId, "--data", args.dataRoot];
  const argLines = argv.map((a) => `    <string>${a}</string>`).join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${launchdLabel(args.jobId)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    argLines,
    "  </array>",
    "  <key>StartCalendarInterval</key>",
    "  <dict>",
    "    <key>Hour</key>",
    `    <integer>${args.hour}</integer>`,
    "    <key>Minute</key>",
    `    <integer>${args.minute}</integer>`,
    "  </dict>",
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

export function installLaunchdJob(args: {
  runner: LaunchctlRunner; home: string; jobId: string; plist: string;
}): string {
  const p = launchdPlistPath(args.home, args.jobId);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, args.plist, "utf8");
  args.runner.load(p);
  return p;
}

export function uninstallLaunchdJob(args: { runner: LaunchctlRunner; home: string; jobId: string }): void {
  const p = launchdPlistPath(args.home, args.jobId);
  args.runner.unload(p); // revert first
  if (existsSync(p)) rmSync(p);
}

// Pure renderer for the always-on panel daemon. Unlike renderLaunchdPlist (a
// once-a-day cron via StartCalendarInterval), this is a supervised long-running
// daemon: RunAtLoad starts it at login, KeepAlive restarts it if it ever exits —
// so the loopback panel URL always responds and survives reboots. The job is
// loopback-only (the `panel serve` command binds 127.0.0.1 and is token-gated).
// ProgramArguments invoke: <node> <cli> panel serve --port <port> --data <dataRoot>.
export function renderPanelDaemonPlist(args: {
  execPath: string; cliPath: string; dataRoot: string; port: number;
}): string {
  const argv = [args.execPath, args.cliPath, "panel", "serve", "--port", String(args.port), "--data", args.dataRoot];
  const argLines = argv.map((a) => `    <string>${a}</string>`).join("\n");
  const logBase = join(args.dataRoot, "control", "panel.daemon");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${launchdLabel("panel")}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    argLines,
    "  </array>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>StandardOutPath</key>",
    `  <string>${logBase}.out.log</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${logBase}.err.log</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}
