import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { walkVault, DEFAULT_EXCLUDES, MAX_FILE_BYTES } from "../src/kernel/corpus/walk.js";

describe("walkVault", () => {
  let vaultDir: string;
  let outsideDir: string;

  beforeEach(() => {
    vaultDir = mkdtempSync(join(tmpdir(), "corpus-walk-"));
    outsideDir = mkdtempSync(join(tmpdir(), "corpus-walk-outside-"));

    writeFileSync(join(vaultDir, "a.md"), "# A\nbody", "utf8");
    mkdirSync(join(vaultDir, "sub"));
    writeFileSync(join(vaultDir, "sub", "b.md"), "# B\nbody", "utf8");

    mkdirSync(join(vaultDir, "node_modules"));
    writeFileSync(join(vaultDir, "node_modules", "x.md"), "# X\nbody", "utf8");
    mkdirSync(join(vaultDir, ".git"));
    writeFileSync(join(vaultDir, ".git", "y.md"), "# Y\nbody", "utf8");
    mkdirSync(join(vaultDir, ".worktrees"));
    writeFileSync(join(vaultDir, ".worktrees", "z.md"), "# Z\nbody", "utf8");
    mkdirSync(join(vaultDir, ".obsidian"));
    writeFileSync(join(vaultDir, ".obsidian", "o.md"), "# O\nbody", "utf8");

    writeFileSync(join(vaultDir, "image.png"), "not-really-a-png", "utf8");
    writeFileSync(join(vaultDir, "big.md"), "a".repeat(MAX_FILE_BYTES + 1), "utf8");

    writeFileSync(join(outsideDir, "c.md"), "# outside\nsecret", "utf8");
    symlinkSync(join(outsideDir, "c.md"), join(vaultDir, "link.md"));
  });

  it("returns only real .md files, relative paths, sorted, excluding junk dirs, symlinks, oversize", () => {
    const files = walkVault(vaultDir);
    expect(files.map((f) => f.relPath)).toEqual(["a.md", "sub/b.md"]);
    for (const f of files) {
      expect(f.size).toBeGreaterThan(0);
      expect(f.absPath.startsWith(vaultDir)).toBe(true);
    }
  });

  it("honors extra excludes", () => {
    expect(walkVault(vaultDir, ["sub"]).map((f) => f.relPath)).toEqual(["a.md"]);
  });

  it("exposes the default excludes and max file size as constants", () => {
    expect(DEFAULT_EXCLUDES).toContain("node_modules");
    expect(DEFAULT_EXCLUDES).toContain(".git");
    expect(DEFAULT_EXCLUDES).toContain(".worktrees");
    expect(DEFAULT_EXCLUDES).toContain(".obsidian");
    expect(MAX_FILE_BYTES).toBe(512 * 1024);
  });
});
