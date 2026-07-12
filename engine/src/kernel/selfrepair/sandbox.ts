// engine/src/kernel/selfrepair/sandbox.ts
//
// Sandbox profile + command builders + the sandboxed-exec primitive for the
// self-repair verifier (§1.2 of the self-repair plan). Nothing here trusts
// the candidate: allow-write is worktree + a fresh run tmpdir ONLY, and every
// other write target that matters (main's built dist, any node_modules, the
// real .git, the control vault, LaunchAgents) is an explicit deny — macOS's
// sandbox filter resolves a deny against an overlapping allow in favor of the
// deny (verified empirically: a `(deny file-write* (regex ".../node_modules"))`
// clause blocks writes even when a broader `(allow file-write* (subpath ...))`
// covers the same directory). Network is denied outright.
//
// Paths are realpath'd before being embedded in the profile: macOS's sandbox
// matches the RESOLVED path, and `/tmp` itself is a symlink to
// `/private/var/...` on every Mac — an un-resolved path silently denies
// writes to a directory the caller believes is allowed. Verified empirically
// against a live sandbox-exec invocation before this file was written.
//
// Base policy is `(allow default)` + a blanket `(deny file-write*)`, NOT
// `(deny default)`: a real `node` process (tsc/vitest) needs broad sysctl /
// mach-lookup / process-info access just to boot its own runtime (V8's
// startup queries OS info natively) — under `(deny default)` node crashes
// with a native assertion failure before it ever reaches our code, verified
// empirically. Writes are what must be walled off, so writes get their own
// deny-by-default; everything else stays allowed.
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface SandboxProfileArgs {
  worktree: string;
  tmp: string;
  repoRoot: string;
  home: string;
  // Verify (default) denies ALL network. A `try` preview must serve the
  // candidate panel on a loopback port, so it instead denies only OUTBOUND
  // network — bind/inbound stay allowed so the local server can listen, but the
  // candidate can never phone home or exfiltrate. The write-denies (~/.janus,
  // dist, .git, node_modules, LaunchAgents) are identical in both modes: that
  // is the load-bearing defense — candidate code cannot forge the ledger, clear
  // the killswitch, or write a reload intent regardless of network posture.
  allowLoopbackServe?: boolean;
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path; // not-yet-created path (e.g. an outDir) — embed as given, still correct for deny clauses
  }
}

export function renderSandboxProfile(args: SandboxProfileArgs): string {
  const worktree = safeRealpath(args.worktree);
  const tmp = safeRealpath(args.tmp);
  const repoRoot = safeRealpath(args.repoRoot);
  const home = safeRealpath(args.home);

  const lines = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* (subpath "${worktree}"))`,
    `(allow file-write* (subpath "${tmp}"))`,
    `(deny file-write* (subpath "${join(repoRoot, "engine", "dist")}"))`,
    '(deny file-write* (regex #"/node_modules(/|$)"))',
    `(deny file-write* (subpath "${join(repoRoot, ".git")}"))`,
    `(deny file-write* (subpath "${join(home, ".janus")}"))`,
    `(deny file-write* (subpath "${join(home, "Library", "LaunchAgents")}"))`,
    args.allowLoopbackServe ? "(deny network-outbound)" : "(deny network*)",
  ];
  return lines.join("\n") + "\n";
}

// Writes a rendered profile to a fresh 0700 tmp file and returns its path.
// Shared by the blocking runSandboxed primitive (verify) and the detached
// `try` serve (engine-commands) so both wrap their subprocess identically.
export function writeSandboxProfile(profile: string): string {
  const profileDir = mkdtempSync(join(tmpdir(), "janus-sbx-profile-"));
  const profileFile = join(profileDir, "profile.sb");
  writeFileSync(profileFile, profile);
  return profileFile;
}

// Argv for `sandbox-exec` that runs `cmd ...args` under the given profile file.
// The single chokepoint through which every candidate-code subprocess (build
// or serve) is walled off — nothing self-repair executes may bypass this.
export function sandboxExecArgv(profileFile: string, cmd: string, args: string[]): string[] {
  return ["-f", profileFile, cmd, ...args];
}

// Pins the config (owned by the repo under repair, per Delta-1.2 — the
// worktree's own copy of vitest.config.ts is Tier 0 and never trusted) while
// overriding --root to point at the target tree (pristine HEAD copy or the
// live candidate worktree, both share the same relative `engine/` layout).
// A verify run executes exactly ONE test file (verify.ts:125), so a worker pool
// yields no speedup — it only multiplies processes. This run is itself spawned
// from inside the outer suite's own pool, so leaving the nested pool unbounded
// fans out to cores^2 node processes and freezes the machine.
export function vitestArgs(mainRepoRoot: string, targetRoot: string, extra: string[] = []): string[] {
  return [
    "run",
    "--config",
    join(mainRepoRoot, "engine", "vitest.config.ts"),
    "--root",
    join(targetRoot, "engine"),
    "--no-file-parallelism",
    "--poolOptions.threads.maxThreads=1",
    ...extra,
  ];
}

// TMPDIR is forced into the run tmpdir alongside VITEST_CACHE_DIR: Vite's own
// internals (dep-cache bookkeeping, not just vitest's results cache) call
// node's os.tmpdir() directly for scratch directories outside VITEST_CACHE_DIR
// — verified empirically, that write lands OUTSIDE the sandbox's allow-write
// set (only worktree + tmp are allowed) and the run dies with a raw EPERM
// from inside Vite rather than a clean check failure. Pointing TMPDIR at the
// (caller-created) run tmpdir keeps every such write inside the sandbox.
export function buildSandboxEnv(args: { tmp: string; base?: NodeJS.ProcessEnv }): NodeJS.ProcessEnv {
  return {
    ...(args.base ?? process.env),
    VITEST_CACHE_DIR: join(args.tmp, "vitest-cache"),
    TMPDIR: args.tmp,
  } as NodeJS.ProcessEnv;
}

export type SuiteResults = Record<string, boolean>;

// Only passed-on-head -> failed(or-absent)-on-candidate entries reject —
// a file that already failed on HEAD (the suite's known-flaky case) failing
// again on the candidate is not newly red, and a file the candidate deletes
// counts as newly red if it used to pass (deletion is not a way to launder a
// broken test out of the suite).
export function compareSuites(head: SuiteResults, candidate: SuiteResults): string[] {
  return Object.keys(head)
    .filter((file) => head[file] === true)
    .filter((file) => candidate[file] !== true)
    .sort();
}

export interface SandboxRunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function runSandboxed(
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; profile: string },
): SandboxRunResult {
  const profileFile = writeSandboxProfile(opts.profile);
  const result = spawnSync("sandbox-exec", sandboxExecArgv(profileFile, cmd, args), {
    cwd: opts.cwd,
    env: opts.env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

// ── Toolchain resolution ─────────────────────────────────────────────────
//
// The candidate worktree never gets its own node_modules (Delta-4 — no
// symlinking into the worktree, ever). tsc/vitest are resolved from THIS
// running engine's own installation instead: whatever Janus install is doing
// the verifying owns the toolchain, matching Delta-4's "main's toolchain"
// intent without depending on install layout (npm workspaces hoist
// dependencies to the repo-root node_modules on this checkout — engine's own
// node_modules is empty — so both locations are probed).
const THIS_FILE = fileURLToPath(import.meta.url);
// engine/{src,dist}/kernel/selfrepair/sandbox.ts(.js) -> up 4 = engine/
function engineDir(): string {
  return dirname(dirname(dirname(dirname(THIS_FILE))));
}

function toolchainNodeModules(): string {
  const local = join(engineDir(), "node_modules");
  if (existsSync(join(local, "typescript")) && existsSync(join(local, "vitest"))) return local;
  return join(dirname(engineDir()), "node_modules");
}

export function tscBinPath(): string {
  return join(toolchainNodeModules(), "typescript", "bin", "tsc");
}

export function vitestBinPath(): string {
  return join(toolchainNodeModules(), "vitest", "vitest.mjs");
}
