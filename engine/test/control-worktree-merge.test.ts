// engine/test/control-worktree-merge.test.ts
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWorktree, commitWorktree, mergeBranch, removeWorktree, worktreeRoot, deleteBranch } from "../src/kernel/control/worktree.js";

describe("BC2 worktree commit + merge", () => {
  it("commits a worktree branch and merges it into master with lineage", () => {
    const repo = mkdtempSync(join(tmpdir(), "janus-merge-repo-"));
    const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
    git("init", "-q", "-b", "master");
    git("config", "user.email", "t@t.t");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "seed.txt"), "seed\n");
    git("add", "-A"); git("commit", "-q", "-m", "init");

    const wt = join(tmpdir(), `janus-merge-wt-${process.pid}`);
    createWorktree(repo, wt, "janus/skill-x");
    try {
      writeFileSync(join(wt, "skill.txt"), "hello\n");
      commitWorktree(wt, "skill: add x");
      mergeBranch(repo, "janus/skill-x", "promote x");
      expect(existsSync(join(repo, "skill.txt"))).toBe(true);
      expect(readFileSync(join(repo, "skill.txt"), "utf8")).toBe("hello\n");
      const log = execFileSync("git", ["-C", repo, "log", "--oneline"], { stdio: "pipe" }).toString();
      expect(log).toContain("promote x");
    } finally { removeWorktree(repo, wt); }
  });

  it("worktreeRoot is a sibling of the repo", () => {
    expect(worktreeRoot("/a/b/janus")).toBe("/a/b/.janus-worktrees");
  });
});

it("deleteBranch removes a branch and is a no-op when the branch is absent", () => {
  const repo = mkdtempSync(join(tmpdir(), "janus-delbranch-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  git("init", "-q", "-b", "master");
  git("config", "user.email", "t@t.t"); git("config", "user.name", "t");
  git("commit", "-q", "--allow-empty", "-m", "init");
  git("branch", "janus/skill-x");
  expect(git("branch").toString()).toContain("janus/skill-x");
  // Deletes an existing branch...
  expect(() => deleteBranch(repo, "janus/skill-x")).not.toThrow();
  expect(git("branch").toString()).not.toContain("janus/skill-x");
  // ...and is idempotent on an absent branch (the re-propose guarantee).
  expect(() => deleteBranch(repo, "janus/skill-x")).not.toThrow();
});
