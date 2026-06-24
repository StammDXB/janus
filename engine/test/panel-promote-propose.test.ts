// engine/test/panel-promote-propose.test.ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { proposePanelLayout } from "../src/kernel/panel/promote.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { DEFAULT_LAYOUT } from "../src/kernel/panel/layout.js";
const VALID_LAYOUT_JSON = JSON.stringify(DEFAULT_LAYOUT, null, 2);
let repo: string;
let baselinePath: string;
function git(cwd: string, args: string[]): void { execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" }); }

beforeEach(() => {
  const base = mkdtempSync(join(tmpdir(), "janus-panel-repo-"));
  repo = join(base, "repo");
  mkdirSync(repo);
  git(repo, ["init", "-q"]);
  git(repo, ["config", "user.email", "t@t"]); git(repo, ["config", "user.name", "t"]);
  mkdirSync(join(repo, "data"), { recursive: true });
  initData(join(repo, "data"));
  git(repo, ["add", "-A"]); git(repo, ["commit", "-q", "-m", "seed"]);
  baselinePath = join(repo, "test-baseline.json");
});
afterEach(() => { try { rmSync(join(repo, ".."), { recursive: true, force: true }); } catch {} });

const auditorPass = new FakeAdapter('{"verdict":"PASS"}');

describe("proposePanelLayout", () => {
  it("a valid layout edit is auto-merge-eligible but PROPOSE-only (no merge)", async () => {
    const dataRoot = join(repo, "data");
    const newLayout = { ...DEFAULT_LAYOUT, title: "Janus — Mission Control" };
    const res = await proposePanelLayout({
      dataRoot, repoRoot: repo, realm: "business", newLayoutJson: JSON.stringify(newLayout, null, 2),
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:00:00Z",
    });
    expect(res.verdict.disposition).toBe("auto-merge-eligible");
    expect(res.verdict.admit).toBe(false); // PROPOSE-only
  });
  it("an out-of-catalog layout edit is rejected by the gate", async () => {
    const dataRoot = join(repo, "data");
    const bad = { version: 1, title: "X", panels: [{ type: "raw-iframe", src: "http://evil" }] };
    const res = await proposePanelLayout({
      dataRoot, repoRoot: repo, realm: "business", newLayoutJson: JSON.stringify(bad),
      baselinePath, auditorLlm: auditorPass, now: "2026-06-23T00:00:00Z",
    });
    expect(res.verdict.disposition).toBe("reject");
  });

  it("re-propose after a must-propose succeeds (branch does not linger)", async () => {
    const concern = () => new FakeAdapter('{"verdict":"CONCERN","findings":["x"]}');
    // VALID_LAYOUT_JSON = the same valid layout string the file's other tests use.
    const base = {
      dataRoot: join(repo, "data"), repoRoot: repo, realm: "business" as const,
      newLayoutJson: VALID_LAYOUT_JSON, baselinePath, now: "2026-06-23T00:00:00Z",
    };
    const r1 = await proposePanelLayout({ ...base, auditorLlm: concern() });
    expect(r1.verdict.disposition).toBe("must-propose");
    const r2 = await proposePanelLayout({ ...base, auditorLlm: concern() });
    expect(r2.verdict.disposition).toBe("must-propose");
  });
});
