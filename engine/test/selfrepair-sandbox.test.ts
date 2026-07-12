// engine/test/selfrepair-sandbox.test.ts
//
// Pure unit tests for the sandbox profile/command builders (§1.2 of the
// self-repair plan). No subprocess spawning here — that's covered by the
// darwin-gated integration test (selfrepair-verify.integration.test.ts).
import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import {
  renderSandboxProfile,
  vitestArgs,
  buildSandboxEnv,
  compareSuites,
} from "../src/kernel/selfrepair/sandbox.js";

describe("renderSandboxProfile", () => {
  it("denies by default and allows write only for worktree + tmp", () => {
    const worktree = mkdtempSync(join(tmpdir(), "janus-sbx-wt-"));
    const tmp = mkdtempSync(join(tmpdir(), "janus-sbx-tmp-"));
    const profile = renderSandboxProfile({
      worktree,
      tmp,
      repoRoot: "/Users/x/janus",
      home: "/Users/x",
    });

    expect(profile).toContain("(allow default)");
    expect(profile).toContain("(deny file-write*)");
    const allowWriteLines = profile.split("\n").filter((l) => l.startsWith("(allow file-write*"));
    expect(allowWriteLines).toHaveLength(2);
    expect(allowWriteLines.some((l) => l.includes(worktree))).toBe(true);
    expect(allowWriteLines.some((l) => l.includes(tmp))).toBe(true);
  });

  it("explicitly denies dist, node_modules, .git, ~/.janus, LaunchAgents, and network", () => {
    const worktree = mkdtempSync(join(tmpdir(), "janus-sbx-wt2-"));
    const tmp = mkdtempSync(join(tmpdir(), "janus-sbx-tmp2-"));
    const profile = renderSandboxProfile({
      worktree,
      tmp,
      repoRoot: "/Users/x/janus",
      home: "/Users/x",
    });

    expect(profile).toContain("/Users/x/janus/engine/dist");
    expect(profile).toContain("node_modules");
    expect(profile).toContain("/Users/x/janus/.git");
    expect(profile).toContain("/Users/x/.janus");
    expect(profile).toContain("/Users/x/Library/LaunchAgents");
    expect(profile).toContain("(deny network*)");
  });
});

describe("vitestArgs", () => {
  it("pins --config <mainRepo>/engine/vitest.config.ts and --root <worktree>/engine", () => {
    const args = vitestArgs("/Users/x/janus", "/Users/x/janus-repair-wt/fix-1");
    const configIdx = args.indexOf("--config");
    const rootIdx = args.indexOf("--root");
    expect(configIdx).toBeGreaterThanOrEqual(0);
    expect(rootIdx).toBeGreaterThanOrEqual(0);
    expect(args[configIdx + 1]).toBe("/Users/x/janus/engine/vitest.config.ts");
    expect(args[rootIdx + 1]).toBe("/Users/x/janus-repair-wt/fix-1/engine");
  });

  it("passes through extra file-filter args", () => {
    const args = vitestArgs("/Users/x/janus", "/Users/x/wt", ["/abs/test/x.test.ts"]);
    expect(args).toContain("/abs/test/x.test.ts");
  });

  // A sandboxed verify run executes exactly one test file (verify.ts:125), so a
  // worker pool buys no speedup — it only multiplies processes. Nested inside the
  // outer suite's own pool it fans out to cores^2 and buries the machine.
  it("runs single-threaded — a nested run must not spawn its own worker pool", () => {
    const args = vitestArgs("/Users/x/janus", "/Users/x/wt", ["/abs/test/x.test.ts"]);
    expect(args).toContain("--no-file-parallelism");
    expect(args).toContain("--poolOptions.threads.maxThreads=1");
  });
});

describe("buildSandboxEnv", () => {
  it("forces VITEST_CACHE_DIR into the run tmpdir", () => {
    const env = buildSandboxEnv({ tmp: "/tmp/janus-run-abc", base: { PATH: "/usr/bin" } });
    expect(env.VITEST_CACHE_DIR).toBe(join("/tmp/janus-run-abc", "vitest-cache"));
    expect(env.PATH).toBe("/usr/bin");
  });
});

describe("compareSuites", () => {
  it("returns only passed-on-head -> failed-on-candidate entries", () => {
    const head = { "test/a.test.ts": true, "test/b.test.ts": false, "test/c.test.ts": true };
    const candidate = { "test/a.test.ts": false, "test/b.test.ts": false, "test/c.test.ts": true };
    expect(compareSuites(head, candidate)).toEqual(["test/a.test.ts"]);
  });

  it("a HEAD-failing file failing again is NOT newly-red", () => {
    const head = { "test/flaky.test.ts": false };
    const candidate = { "test/flaky.test.ts": false };
    expect(compareSuites(head, candidate)).toEqual([]);
  });

  it("a file missing from the candidate map (deleted) counts as newly-red if it passed on head", () => {
    const head = { "test/gone.test.ts": true };
    const candidate = {};
    expect(compareSuites(head, candidate)).toEqual(["test/gone.test.ts"]);
  });
});
