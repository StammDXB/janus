// engine/test/control-worktree-proposal.test.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { affectedFilesFromDiff, createWorktree, worktreeDiff, removeWorktree } from "../src/kernel/control/worktree.js";
import { writeProposal, readProposal, listProposals, proposeFromWorktree } from "../src/kernel/control/proposal.js";

describe("BC0 worktree diff parsing (pure)", () => {
  it("affectedFilesFromDiff splits, trims, and drops blanks", () => {
    expect(affectedFilesFromDiff("a.ts\nb/c.ts\n\n")).toEqual(["a.ts", "b/c.ts"]);
  });
});

describe("BC0 proposal artifact IO (pure)", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-prop-")); });

  it("writes, reads, and lists a proposal round-trip", () => {
    const p = {
      id: "prop-1", intent: "add skill foo", realm: "business" as const,
      affectedFiles: ["data/skills/foo/SKILL.md"], diff: "+++ foo", evalCaseId: "cap:foo:t1",
      createdAt: "2026-06-22T10:00:00Z",
    };
    writeProposal(dir, p);
    expect(readProposal(dir, "prop-1")).toEqual(p);
    expect(listProposals(dir)).toEqual(["prop-1"]);
  });
});

describe("BC0 git worktree integration", () => {
  it("creates a worktree, captures a diff incl. a new file, and removes it", () => {
    const repo = mkdtempSync(join(tmpdir(), "janus-repo-"));
    const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { stdio: "pipe" });
    git("init", "-q");
    git("config", "user.email", "t@t.t");
    git("config", "user.name", "t");
    writeFileSync(join(repo, "seed.txt"), "seed\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");

    const wt = join(tmpdir(), `janus-wt-${process.pid}`);
    createWorktree(repo, wt, "janus/proposal-test");
    try {
      mkdirSync(join(wt, "data", "skills", "foo"), { recursive: true });
      writeFileSync(join(wt, "data", "skills", "foo", "SKILL.md"), "# foo\n");

      const { diff, affectedFiles } = worktreeDiff(wt);
      expect(affectedFiles).toContain("data/skills/foo/SKILL.md");
      expect(diff).toContain("foo");

      const prop = proposeFromWorktree({
        dataRoot: repo, worktreePath: wt, id: "prop-wt", intent: "add foo",
        realm: "business", evalCaseId: "cap:foo:t1", now: "2026-06-22T10:00:00Z",
      });
      expect(prop.affectedFiles).toContain("data/skills/foo/SKILL.md");
      expect(readProposal(repo, "prop-wt").id).toBe("prop-wt");
    } finally {
      removeWorktree(repo, wt);
    }
  });
});
