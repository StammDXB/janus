import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { readVaults, readVaultsChecked, writeVaults, resolveVaultPath, vaultsConfigPath, type VaultConfig } from "../src/kernel/corpus/vaults.js";

describe("vault config", () => {
  let dataRoot: string; let vaultDir: string;
  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-vault-"));
    initData(dataRoot);
    vaultDir = mkdtempSync(join(tmpdir(), "corpus-"));
    writeFileSync(join(vaultDir, "note.md"), "# Hello\nbody", "utf8");
  });

  it("fails closed: no config file means zero vaults", () => {
    expect(readVaults(dataRoot)).toEqual([]);
  });
  it("round-trips a vault through write/read and validates the mount path exists", () => {
    const v: VaultConfig = { name: "lucas-core", path: vaultDir, realm: "business", readonly: true };
    writeVaults(dataRoot, [v]);
    expect(readVaults(dataRoot)).toEqual([v]);
  });
  it("rejects a config entry whose readonly is not literally true", () => {
    writeFileSync(vaultsConfigPath(dataRoot),
      JSON.stringify({ vaults: [{ name: "x", path: vaultDir, realm: "business", readonly: false }] }), "utf8");
    expect(() => readVaults(dataRoot)).toThrow(/readonly/);
  });
  it("rejects invalid vault names and nonexistent mount paths", () => {
    expect(() => writeVaults(dataRoot, [{ name: "Bad Name!", path: vaultDir, realm: "business", readonly: true }])).toThrow(/name/);
    expect(() => writeVaults(dataRoot, [{ name: "ok", path: join(vaultDir, "nope"), realm: "business", readonly: true }])).toThrow(/path/);
  });

  // An unplugged external drive is an environmental condition, not a config
  // violation: one unavailable mount must not take every other vault down with it.
  describe("unavailable mounts degrade gracefully", () => {
    let goneDir: string;
    beforeEach(() => {
      goneDir = mkdtempSync(join(tmpdir(), "corpus-gone-"));
      writeFileSync(join(goneDir, "x.md"), "# x", "utf8");
      writeVaults(dataRoot, [
        { name: "gone", path: goneDir, realm: "business", readonly: true },
        { name: "here", path: vaultDir, realm: "business", readonly: true },
      ]);
      rmSync(goneDir, { recursive: true, force: true });
    });

    it("skips the missing mount and still returns the healthy vault", () => {
      const vaults = readVaults(dataRoot);
      expect(vaults.map((v) => v.name)).toEqual(["here"]);
    });

    it("reports the skipped mount with a reason via readVaultsChecked", () => {
      const { vaults, skipped } = readVaultsChecked(dataRoot);
      expect(vaults.map((v) => v.name)).toEqual(["here"]);
      expect(skipped).toHaveLength(1);
      expect(skipped[0].name).toBe("gone");
      expect(skipped[0].reason).toMatch(/does not exist|not a directory/i);
    });

    it("still fails closed on a schema violation (readonly not true)", () => {
      writeFileSync(vaultsConfigPath(dataRoot),
        JSON.stringify({ vaults: [{ name: "x", path: vaultDir, realm: "business", readonly: false }] }), "utf8");
      expect(() => readVaults(dataRoot)).toThrow(/readonly/);
    });
  });

  describe("resolveVaultPath — the traversal chokepoint", () => {
    let vaults: VaultConfig[];
    beforeEach(() => { vaults = [{ name: "v", path: vaultDir, realm: "business", readonly: true }]; });

    it("resolves a plain relative path inside the vault", () => {
      expect(resolveVaultPath(vaults, "v", "note.md")).toBe(join(vaultDir, "note.md"));
    });
    it("rejects .. traversal, absolute paths, NUL bytes, backslashes, empty, unknown vault", () => {
      expect(() => resolveVaultPath(vaults, "v", "../etc/passwd")).toThrow(/traversal|invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "a/../../b.md")).toThrow(/traversal|invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "/etc/passwd")).toThrow(/absolute|invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "a .md")).toThrow(/invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "a\\b.md")).toThrow(/invalid/i);
      expect(() => resolveVaultPath(vaults, "v", "")).toThrow(/invalid/i);
      expect(() => resolveVaultPath(vaults, "nope", "note.md")).toThrow(/unknown vault/i);
    });
    it("rejects a symlink that escapes the vault root", () => {
      const outside = mkdtempSync(join(tmpdir(), "outside-"));
      writeFileSync(join(outside, "secret.md"), "secret", "utf8");
      symlinkSync(join(outside, "secret.md"), join(vaultDir, "link.md"));
      expect(() => resolveVaultPath(vaults, "v", "link.md")).toThrow(/outside|escape/i);
    });
  });
});
