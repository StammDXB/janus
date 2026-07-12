// engine/src/kernel/selfrepair/try-launch.ts
//
// Launch planner for `janus engine try <id>` (self-repair review finding #1).
// The `try` preview compiles the candidate worktree and serves it on a loopback
// port so the operator can look at the proposed fix BEFORE approving. That build
// and that server run CANDIDATE code — which, on the documented happy path, may
// legitimately include a change to a GATED file that passed verify+audit but
// still hides a dormant payload. Running it as a bare `node` process with the
// real --data root and full ~/.janus access would let that payload read the
// panel secret / ledger HMAC key, clear the killswitch, forge ledger entries,
// or write reload intents — before any approval tap, and even if the operator
// then rejects. So both subprocesses are walled off behind the SAME sandbox
// profile the verifier uses: deny-write ~/.janus, dist, .git, node_modules, and
// LaunchAgents. The build denies all network; the serve denies only outbound
// (loopback bind must work) so the candidate can be viewed but never exfiltrate.
//
// This is a pure planner: it renders the two profiles and returns the exact
// sandbox-exec argv for each. It spawns nothing — the caller (engine-commands)
// executes build synchronously then spawns serve detached. Keeping the plan
// pure makes the "is it actually sandboxed" property unit-testable without
// running tsc or binding a port.
import { join } from "node:path";
import { renderSandboxProfile, sandboxExecArgv, writeSandboxProfile } from "./sandbox.js";

export interface TryLaunchSpec {
  cmd: string;
  args: string[];
}

export interface PrepareTryLaunchArgs {
  worktreePath: string;
  repoRoot: string;
  dataRoot: string;
  runTmp: string;
  home: string;
  execPath: string;
  tscBin: string;
  port: number;
}

export interface TryLaunchPlan {
  build: TryLaunchSpec;
  serve: TryLaunchSpec;
  distTry: string;
}

export function prepareTryLaunch(args: PrepareTryLaunchArgs): TryLaunchPlan {
  const engineDir = join(args.worktreePath, "engine");
  const distTry = join(engineDir, "dist.try");

  // Build: candidate tsc emits into dist.try INSIDE the worktree (allow-write).
  // No network needed, so deny all of it.
  const buildProfile = writeSandboxProfile(
    renderSandboxProfile({
      worktree: args.worktreePath,
      tmp: args.runTmp,
      repoRoot: args.repoRoot,
      home: args.home,
    }),
  );
  const build: TryLaunchSpec = {
    cmd: "sandbox-exec",
    args: sandboxExecArgv(buildProfile, args.execPath, [
      args.tscBin,
      "-p",
      join(engineDir, "tsconfig.json"),
      "--outDir",
      distTry,
    ]),
  };

  // Serve: run the freshly-built candidate CLI's `panel serve` on the loopback
  // port. Same write-denies; outbound network denied (no exfil), inbound/bind
  // allowed so the local server can listen.
  const serveProfile = writeSandboxProfile(
    renderSandboxProfile({
      worktree: args.worktreePath,
      tmp: args.runTmp,
      repoRoot: args.repoRoot,
      home: args.home,
      allowLoopbackServe: true,
    }),
  );
  const serve: TryLaunchSpec = {
    cmd: "sandbox-exec",
    args: sandboxExecArgv(serveProfile, args.execPath, [
      join(distTry, "cli", "janus.js"),
      "panel",
      "serve",
      "--port",
      String(args.port),
      "--data",
      args.dataRoot,
    ]),
  };

  return { build, serve, distTry };
}
