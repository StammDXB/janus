// engine/src/kernel/control/worktree.ts
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" }).toString();
}

export function affectedFilesFromDiff(nameOnly: string): string[] {
  return nameOnly.split("\n").map((l) => l.trim()).filter(Boolean);
}

export function createWorktree(repoRoot: string, worktreePath: string, branch: string): void {
  git(repoRoot, ["worktree", "add", "-b", branch, worktreePath]);
}

// Stage everything (new + modified) inside the worktree, then diff against HEAD.
// Staging is required so brand-new files (the common self-build case) show up.
export function worktreeDiff(worktreePath: string): { diff: string; affectedFiles: string[] } {
  git(worktreePath, ["add", "-A"]);
  const diff = git(worktreePath, ["diff", "--cached", "HEAD"]);
  const nameOnly = git(worktreePath, ["diff", "--cached", "--name-only", "HEAD"]);
  return { diff, affectedFiles: affectedFilesFromDiff(nameOnly) };
}

// Requires git >= 2.17 (the `git worktree remove` subcommand). Modern macOS/Linux ship newer.
export function removeWorktree(repoRoot: string, worktreePath: string): void {
  git(repoRoot, ["worktree", "remove", "--force", worktreePath]);
}

// Delete a branch ref. Tolerant by design: `branch -D` on an absent branch (never
// created, already deleted, or pruned) throws, and we treat that as a no-op so a
// re-propose of the same deterministic branch name never trips "branch already
// exists" on the next `worktree add -b`. Callers always removeWorktree() first, so
// the branch is never checked out — branch-absent is the only expected failure.
// `-D` (force) is deliberate, not lazy: a discarded must-propose branch is
// intentionally unmerged, so `-d` would refuse it and re-leave the lingering branch.
export function deleteBranch(repoRoot: string, branch: string): void {
  try {
    git(repoRoot, ["branch", "-D", branch]);
  } catch {
    // Branch absent — nothing to delete.
  }
}

// ── BC2 promotion helpers ────────────────────────────────────────────────────

export function commitWorktree(worktreePath: string, message: string): void {
  git(worktreePath, ["add", "-A"]);
  git(worktreePath, ["commit", "-q", "-m", message]);
}

export function mergeBranch(repoRoot: string, branch: string, message: string): void {
  git(repoRoot, ["merge", "--no-ff", "-m", message, branch]);
}

// Worktrees live OUTSIDE the repo (sibling dir) so they never nest inside the
// tracked tree. Gitignored anyway via `.janus-worktrees/`.
export function worktreeRoot(repoRoot: string): string {
  return join(dirname(repoRoot), ".janus-worktrees");
}
