// engine/test/cli-rollback.test.ts
//
// `janus rollback` (§1.3/§1.5, Task 11) — the manual dist-only escape hatch.
// JANUS_CONTROL_HOME is auto-set per test by test/setup.ts.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { distsDir, lastGoodDistPath } from "../src/kernel/control/paths.js";
import { rollbackToLastGood } from "../src/cli/rollback-command.js";

const cleanupDirs: string[] = [];
afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "janus-rollback-repo-"));
  cleanupDirs.push(repo);
  return repo;
}

describe("rollbackToLastGood", () => {
  it("refuses when no last-good.json has ever been recorded", () => {
    const repo = makeRepo();
    const result = rollbackToLastGood(repo);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no last-good\.json/);
  });

  it("refuses when last-good.json points at a hash with no banked snapshot", () => {
    const repo = makeRepo();
    mkdirSync(join(lastGoodDistPath(), ".."), { recursive: true });
    writeFileSync(lastGoodDistPath(), JSON.stringify({ hash: "missinghash", hmac: "x" }));
    const result = rollbackToLastGood(repo);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/not found/);
  });

  it("restores the banked dist bytes and reports the hash", () => {
    const repo = makeRepo();
    const distDir = join(repo, "engine", "dist");
    mkdirSync(join(distDir, "cli"), { recursive: true });
    writeFileSync(join(distDir, "cli", "janus.js"), "console.log('broken');\n");

    const snapshotDir = join(distsDir(), "goodhash");
    mkdirSync(join(snapshotDir, "cli"), { recursive: true });
    writeFileSync(join(snapshotDir, "cli", "janus.js"), "console.log('good');\n");
    writeFileSync(lastGoodDistPath(), JSON.stringify({ hash: "goodhash", hmac: "x" }));

    const result = rollbackToLastGood(repo);
    expect(result).toMatchObject({ ok: true, hash: "goodhash" });
    expect(readFileSync(join(distDir, "cli", "janus.js"), "utf8")).toBe("console.log('good');\n");
  });
});

describe("janus rollback CLI", () => {
  it("registers the rollback command", () => {
    const program = buildProgram();
    const cmd = program.commands.find((c) => c.name() === "rollback");
    expect(cmd).toBeDefined();
  });
});
