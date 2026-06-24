// engine/test/panel-promote-apply.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { proposePanelLayout, applyPanelLayout } from "../src/kernel/panel/promote.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { DEFAULT_LAYOUT, layoutPath, parseLayout } from "../src/kernel/panel/layout.js";
import { readProposal } from "../src/kernel/control/proposal.js";
let repo: string;
let baselinePath: string;
function git(cwd: string, a: string[]): string { return execFileSync("git", ["-C", cwd, ...a], { stdio: "pipe" }).toString(); }

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), "janus-panel-apply-"));
  repo = join(base, "repo");
  mkdirSync(repo);
  git(repo, ["init", "-q"]); git(repo, ["config", "user.email", "t@t"]); git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(repo, "data"), { recursive: true }); initData(join(repo, "data"));
  git(repo, ["add", "-A"]); git(repo, ["commit", "-q", "-m", "seed"]);
  baselinePath = join(repo, "test-baseline.json");
});
afterEach(() => { try { rmSync(join(repo, ".."), { recursive: true, force: true }); } catch {} });

const auditorPass = new FakeAdapter('{"verdict":"PASS"}');

describe("applyPanelLayout", () => {
  it("merges an eligible layout edit with git lineage and updates the live layout", async () => {
    const dataRoot = join(repo, "data");
    const NEW_TITLE = "Janus — Mission Control";
    const newLayout = { ...DEFAULT_LAYOUT, title: NEW_TITLE };
    const prop = await proposePanelLayout({
      dataRoot, repoRoot: repo, realm: "business", newLayoutJson: JSON.stringify(newLayout, null, 2),
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:00:00Z",
    });
    expect(prop.verdict.disposition).toBe("auto-merge-eligible");
    const res = await applyPanelLayout({
      dataRoot, repoRoot: repo, proposalId: prop.proposalId,
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:01:00Z",
    });
    expect(res.applied).toBe(true);
    expect(parseLayout(readFileSync(layoutPath(dataRoot), "utf8")).title).toBe(NEW_TITLE);
    expect(git(repo, ["log", "--oneline"]).toLowerCase()).toContain("panel");
  });

  it("blocks apply when the kept worktree is tampered with an engine/ file after propose", async () => {
    const dataRoot = join(repo, "data");
    const newLayout = { ...DEFAULT_LAYOUT, title: "Tamper Test Layout" };
    // Propose a valid auto-merge-eligible layout.
    const prop = await proposePanelLayout({
      dataRoot, repoRoot: repo, realm: "business", newLayoutJson: JSON.stringify(newLayout, null, 2),
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:00:00Z",
    });
    expect(prop.verdict.disposition).toBe("auto-merge-eligible");
    // Tamper: inject an engine/ file into the kept worktree after propose.
    mkdirSync(join(prop.worktreePath, "engine"), { recursive: true });
    writeFileSync(join(prop.worktreePath, "engine", "tamper.ts"), "export const x = 1;\n");
    // Apply must be blocked: live re-derive sees the engine/ file → not safe-class.
    const res = await applyPanelLayout({
      dataRoot, repoRoot: repo, proposalId: prop.proposalId,
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:01:00Z",
    });
    expect(res.applied).toBe(false);
  });

  it("double-apply is refused cleanly and the proposal becomes terminal 'applied'", async () => {
    const dataRoot = join(repo, "data");
    const VALID_LAYOUT_JSON = JSON.stringify({ ...DEFAULT_LAYOUT, title: "Double-Apply Test" }, null, 2);
    const pr = await proposePanelLayout({
      dataRoot, repoRoot: repo, realm: "business",
      newLayoutJson: VALID_LAYOUT_JSON, baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:00:00Z",
    });
    expect(pr.verdict.disposition).toBe("auto-merge-eligible");
    const first = await applyPanelLayout({
      dataRoot, repoRoot: repo, proposalId: pr.proposalId,
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:01:00Z",
    });
    expect(first.applied).toBe(true);
    expect(readProposal(dataRoot, pr.proposalId).disposition).toBe("applied");
    const second = await applyPanelLayout({
      dataRoot, repoRoot: repo, proposalId: pr.proposalId,
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:02:00Z",
    });
    expect(second.applied).toBe(false);
    expect(second.reason).toContain("already applied");
  });
});
