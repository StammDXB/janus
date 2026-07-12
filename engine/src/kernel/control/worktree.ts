// engine/src/kernel/control/worktree.ts
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

// -c core.hooksPath=/dev/null neutralizes any repo hook (pre-commit, post-merge,
// etc.) for every git invocation this helper makes — worktrees share the main
// repo's .git/hooks dir, so an attacker-planted hook must never fire from here.
function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], {
    stdio: "pipe",
  }).toString();
}

export function affectedFilesFromDiff(nameOnly: string): string[] {
  return nameOnly.split("\n").map((l) => l.trim()).filter(Boolean);
}

export function createWorktree(repoRoot: string, worktreePath: string, branch: string): void {
  git(repoRoot, ["worktree", "add", "-b", branch, worktreePath]);
}

// Stage everything (new + modified) inside the worktree, then diff against HEAD.
// Staging is required so brand-new files (the common self-build case) show up.
// --no-textconv --text: never let a repo-configured textconv filter or binary
// heuristic rewrite what the diff shows us — the classifier reads this diff.
export function worktreeDiff(worktreePath: string): { diff: string; affectedFiles: string[] } {
  git(worktreePath, ["add", "-A"]);
  const diff = git(worktreePath, ["diff", "--cached", "--no-textconv", "--text", "HEAD"]);
  const nameOnly = git(worktreePath, ["diff", "--cached", "--name-only", "HEAD"]);
  return { diff, affectedFiles: affectedFilesFromDiff(nameOnly) };
}

export interface RawDiffRecord {
  oldMode: string;
  newMode: string;
  status: string;
  path: string;
  oldPath?: string;
}

// Parses `git diff --cached --raw -z HEAD` output. Each record is a NUL-separated
// header ":oldMode newMode oldSha newSha status" followed by one path (two paths,
// each own NUL-terminated segment, for renames/copies where status starts with R/C).
export function parseRawDiffZ(rawZ: string): RawDiffRecord[] {
  const parts = rawZ.split("\0").filter((p) => p.length > 0);
  const records: RawDiffRecord[] = [];
  let i = 0;
  while (i < parts.length) {
    const header = parts[i];
    if (!header.startsWith(":")) {
      i += 1;
      continue;
    }
    const fields = header.slice(1).split(" ").filter(Boolean);
    const [oldMode, newMode, , , status] = fields;
    const path = parts[i + 1];
    if (status && (status.startsWith("R") || status.startsWith("C"))) {
      const newPath = parts[i + 2];
      records.push({ oldMode, newMode, status, path: newPath, oldPath: path });
      i += 3;
    } else {
      records.push({ oldMode, newMode, status, path });
      i += 2;
    }
  }
  return records;
}

// Same staging + rendering as worktreeDiff, plus the raw record parse the
// classifier needs (mode flips, symlinks, renames) that name-only/patch text
// alone cannot reveal.
export function worktreeDiffRaw(
  worktreePath: string,
): { diff: string; records: RawDiffRecord[]; affectedFiles: string[] } {
  git(worktreePath, ["add", "-A"]);
  const diff = git(worktreePath, ["diff", "--cached", "--no-textconv", "--text", "HEAD"]);
  const rawZ = git(worktreePath, ["diff", "--cached", "--raw", "-z", "HEAD"]);
  const records = parseRawDiffZ(rawZ);
  const affectedFiles = records.map((r) => r.path);
  return { diff, records, affectedFiles };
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
  git(worktreePath, ["commit", "-q", "--no-verify", "-m", message]);
}

export function mergeBranch(repoRoot: string, branch: string, message: string): void {
  git(repoRoot, ["merge", "--no-ff", "-m", message, branch]);
}

// Worktrees live OUTSIDE the repo (sibling dir) so they never nest inside the
// tracked tree. Gitignored anyway via `.janus-worktrees/`.
export function worktreeRoot(repoRoot: string): string {
  return join(dirname(repoRoot), ".janus-worktrees");
}

// Engine-repair worktrees CANNOT live under worktreeRoot(): its path contains
// the substring ".janus", which bashSensitiveTokens() denies unconditionally
// (even in engine-repair guard mode) — every agent Bash command naming its
// own cwd would be refused. This dedicated root is a sibling of the repo,
// outside the repo tree AND outside ~/.janus, so the agent-repair guard's
// still-active `.janus` deny never collides with it. (Delta-2, T7.)
export function engineWorktreeRoot(repoRoot: string): string {
  return join(dirname(repoRoot), "janus-repair-wt");
}
