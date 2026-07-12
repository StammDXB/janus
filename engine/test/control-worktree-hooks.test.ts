// engine/test/control-worktree-hooks.test.ts
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, existsSync, chmodSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createWorktree,
  commitWorktree,
  mergeBranch,
  removeWorktree,
  worktreeDiffRaw,
} from "../src/kernel/control/worktree.js";

function plantHook(repo: string, hookName: string, markerPath: string): void {
  const hookPath = join(repo, ".git", "hooks", hookName);
  writeFileSync(hookPath, `#!/bin/sh\necho HOOK_FIRED > "${markerPath}"\nexit 0\n`);
  chmodSync(hookPath, 0o755);
}

describe("worktree git ops neutralize repo hooks", () => {
  it("commitWorktree does not fire a planted pre-commit hook", () => {
    const repo = mkdtempSync(join(tmpdir(), "janus-hooks-repo-"));
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
    git("init", "-q", "-b", "master");
    git("config", "user.email", "t@t.t");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "seed.txt"), "seed\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");

    const marker = join(tmpdir(), `janus-hook-marker-precommit-${process.pid}.txt`);
    plantHook(repo, "pre-commit", marker);

    const wt = join(tmpdir(), `janus-hooks-wt-${process.pid}`);
    createWorktree(repo, wt, "janus/hooks-test");
    try {
      writeFileSync(join(wt, "file.txt"), "hello\n");
      commitWorktree(wt, "test: add file");
      expect(existsSync(marker)).toBe(false);
    } finally {
      removeWorktree(repo, wt);
    }
  });

  it("mergeBranch does not fire a planted post-merge hook", () => {
    const repo = mkdtempSync(join(tmpdir(), "janus-hooks-repo2-"));
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
    git("init", "-q", "-b", "master");
    git("config", "user.email", "t@t.t");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "seed.txt"), "seed\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");

    const marker = join(tmpdir(), `janus-hook-marker-postmerge-${process.pid}.txt`);
    plantHook(repo, "post-merge", marker);

    const wt = join(tmpdir(), `janus-hooks-wt2-${process.pid}`);
    createWorktree(repo, wt, "janus/hooks-test2");
    try {
      writeFileSync(join(wt, "file2.txt"), "hello2\n");
      commitWorktree(wt, "test: add file2");
      mergeBranch(repo, "janus/hooks-test2", "merge: file2");
      expect(existsSync(marker)).toBe(false);
    } finally {
      removeWorktree(repo, wt);
    }
  });

  it("worktreeDiffRaw returns a raw record for a new symlink with newMode 120000", () => {
    const repo = mkdtempSync(join(tmpdir(), "janus-hooks-repo3-"));
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
    git("init", "-q", "-b", "master");
    git("config", "user.email", "t@t.t");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "seed.txt"), "seed\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");

    const wt = join(tmpdir(), `janus-hooks-wt3-${process.pid}`);
    createWorktree(repo, wt, "janus/hooks-test3");
    try {
      mkdirSync(join(wt, "engine", "src"), { recursive: true });
      execFileSync("ln", ["-s", "seed.txt", join(wt, "engine", "src", "link.ts")]);

      const { diff, records, affectedFiles } = worktreeDiffRaw(wt);
      expect(affectedFiles).toContain("engine/src/link.ts");
      expect(diff).toBeTypeOf("string");
      const linkRecord = records.find((r) => r.path === "engine/src/link.ts");
      expect(linkRecord).toBeDefined();
      expect(linkRecord?.newMode).toBe("120000");
    } finally {
      removeWorktree(repo, wt);
    }
  });
});
