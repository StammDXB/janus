// engine/test/selfrepair-try-launch.test.ts
//
// Pure unit tests for prepareTryLaunch (self-repair review finding #1): the
// `janus engine try` preview must build AND serve the candidate worktree under
// a sandbox-exec profile, never as a raw unsandboxed process with full
// control-plane privileges. These tests assert the launch PLAN wraps both
// subprocesses in sandbox-exec and that the profiles deny writes to ~/.janus,
// dist, and .git — the defense the finding requires. No subprocess is spawned
// here; the real sandbox semantics are covered by the darwin verify
// integration test.
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareTryLaunch } from "../src/kernel/selfrepair/try-launch.js";

function baseArgs() {
  const worktreePath = mkdtempSync(join(tmpdir(), "janus-try-wt-"));
  const runTmp = mkdtempSync(join(tmpdir(), "janus-try-tmp-"));
  return {
    worktreePath,
    repoRoot: "/Users/x/janus",
    dataRoot: "/Users/x/janus-data",
    runTmp,
    home: "/Users/x",
    execPath: "/usr/local/bin/node",
    tscBin: "/Users/x/janus/node_modules/typescript/bin/tsc",
    port: 7778,
  };
}

describe("prepareTryLaunch", () => {
  it("wraps the candidate BUILD in sandbox-exec with a no-network, control-plane-write-deny profile", () => {
    const plan = prepareTryLaunch(baseArgs());

    expect(plan.build.cmd).toBe("sandbox-exec");
    expect(plan.build.args[0]).toBe("-f");
    const profileFile = plan.build.args[1];
    expect(plan.build.args).toContain("/Users/x/janus/node_modules/typescript/bin/tsc");
    expect(plan.build.args).toContain(plan.distTry);

    const profile = readFileSync(profileFile, "utf8");
    expect(profile).toContain("/Users/x/.janus"); // deny-write control home
    expect(profile).toContain("/Users/x/janus/engine/dist"); // deny-write main dist
    expect(profile).toContain("/Users/x/janus/.git"); // deny-write real git
    expect(profile).toContain("(deny network*)"); // build needs no network at all
  });

  it("wraps the candidate SERVE in sandbox-exec, denies OUTBOUND network (loopback bind stays allowed), and never runs raw node", () => {
    const plan = prepareTryLaunch(baseArgs());

    expect(plan.serve.cmd).toBe("sandbox-exec");
    expect(plan.serve.args[0]).toBe("-f");
    const profileFile = plan.serve.args[1];
    // the node binary + the built candidate CLI + the panel serve invocation
    expect(plan.serve.args).toContain("/usr/local/bin/node");
    expect(plan.serve.args.some((a) => a.endsWith(join("cli", "janus.js")))).toBe(true);
    expect(plan.serve.args).toContain("panel");
    expect(plan.serve.args).toContain("serve");
    expect(plan.serve.args).toContain("--data");
    expect(plan.serve.args).toContain("/Users/x/janus-data");
    // node is the FIRST program argument after the profile file — the candidate
    // is never the argv[0] of a bare process.
    expect(plan.serve.args.indexOf("/usr/local/bin/node")).toBe(2);

    const profile = readFileSync(profileFile, "utf8");
    expect(profile).toContain("/Users/x/.janus"); // still deny-write control home
    expect(profile).toContain("(deny network-outbound)"); // no exfil
    expect(profile).not.toContain("(deny network*)"); // but loopback serve can bind
  });

  it("builds into an outDir inside the worktree (allow-write), never into main's dist", () => {
    const args = baseArgs();
    const plan = prepareTryLaunch(args);
    expect(plan.distTry.startsWith(args.worktreePath)).toBe(true);
    expect(plan.distTry).not.toContain("/Users/x/janus/engine/dist");
  });
});
