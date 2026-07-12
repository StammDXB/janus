import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { daemonLogBase } from "./paths.js";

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
// Hour/Minute below are LOCAL time (launchd's StartCalendarInterval has no timezone
// field — it always fires in the machine's local zone, e.g. Dubai for this operator).
// Documented launchd behavior: if the Mac is asleep at the scheduled moment, the
// missed interval is coalesced and fires once on wake — no code needed here, this
// is why a sleeping laptop still gets its 08:40 observe / 09:00 anticipate run.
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

// engine/dist/cli/janus.js -> engine/boot/shim.mjs (siblings under engine/).
// The shim, not the compiled CLI, is what launchd must exec directly — it
// performs the reload-intent probation bump / auto-rollback check on every
// boot (§1.3) before ever importing the real CLI itself.
function shimPathFromCliPath(cliPath: string): string {
  return cliPath.replace(/dist\/cli\/janus\.js$/, "boot/shim.mjs");
}

// Pure renderer for the panel daemon's launcher shell script. launchd bakes
// ProgramArguments in at INSTALL time; if we point it straight at
// process.execPath (an .nvm path), a later Node upgrade or nvm alias change
// leaves launchd thrash-respawning a node binary that no longer exists. This
// script defers node resolution to FIRE time instead: nvm's newest install
// first, then whatever `node` is on PATH, then common Homebrew locations.
export function renderPanelLauncherScript(args: {
  cliPath: string; dataRoot: string; port: number;
}): string {
  const shimPath = shimPathFromCliPath(args.cliPath);
  return [
    "#!/bin/sh",
    "# Janus panel launcher — resolves node at exec time so a Node upgrade never leaves launchd thrash-respawning a ghost.",
    'NODE="$(ls -d "$HOME/.nvm/versions/node"/*/bin/node 2>/dev/null | sort -V | tail -1)"',
    '[ -x "$NODE" ] || NODE="$(command -v node)"',
    '[ -x "$NODE" ] || NODE=/opt/homebrew/bin/node',
    '[ -x "$NODE" ] || NODE=/usr/local/bin/node',
    '[ -x "$NODE" ] || { echo "janus panel launcher: no node found" >&2; exit 1; }',
    `exec "$NODE" "${shimPath}" panel serve --port ${args.port} --data "${args.dataRoot}"`,
    "",
  ].join("\n");
}

// Pure renderer for the always-on panel daemon. Unlike renderLaunchdPlist (a
// once-a-day cron via StartCalendarInterval), this is a supervised long-running
// daemon: RunAtLoad starts it at login, KeepAlive restarts it if it ever exits —
// so the loopback panel URL always responds and survives reboots. The job is
// loopback-only (the `panel serve` command binds 127.0.0.1 and is token-gated).
// ProgramArguments invoke the launcher script via /bin/sh — node itself is
// resolved inside the script at fire time (see renderPanelLauncherScript), not
// baked in here at install time.
export function renderPanelDaemonPlist(args: {
  launcherPath: string;
}): string {
  const argv = ["/bin/sh", args.launcherPath];
  const argLines = argv.map((a) => `    <string>${a}</string>`).join("\n");
  const logBase = daemonLogBase();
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
    // Worst-case respawn thrash (broken boot -> shim attempt bump -> broken
    // boot -> shim restores last-good) is two respawns, bounded to ~10s each
    // by this floor (§1.3) rather than launchd's rapid-fail default cadence.
    "  <key>ThrottleInterval</key>",
    "  <integer>10</integer>",
    "  <key>StandardOutPath</key>",
    `  <string>${logBase}.out.log</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${logBase}.err.log</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}
