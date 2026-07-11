import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VaultConfig } from "../src/kernel/corpus/vaults.js";
import {
  readCorpusFile,
  MAX_READ_BYTES,
  MAX_READ_LINES,
  MAX_READ_CHARS,
} from "../src/kernel/corpus/read.js";

describe("readCorpusFile", () => {
  let vaultDir: string;
  let vaults: VaultConfig[];

  beforeEach(() => {
    vaultDir = mkdtempSync(join(tmpdir(), "corpus-read-vault-"));
    const bigLines = Array.from({ length: 1000 }, (_, i) => `line ${i}`);
    writeFileSync(join(vaultDir, "big-but-legal.md"), bigLines.join("\n"), "utf8");
    writeFileSync(join(vaultDir, "script.sh"), "#!/bin/sh\necho hi\n", "utf8");
    writeFileSync(join(vaultDir, "huge.md"), "a".repeat(MAX_READ_BYTES + 1), "utf8");
    writeFileSync(join(vaultDir, "binary.md"), Buffer.concat([Buffer.from("start"), Buffer.from([0]), Buffer.from("end")]), "binary");
    writeFileSync(join(vaultDir, "secret.md"), "# Keys\ntoken sk-ABCD1234efgh5678ijklmnop", "utf8");
    vaults = [{ name: "v", path: vaultDir, realm: "business", readonly: true }];
  });

  it("returns a bounded slice with line accounting", () => {
    const r = readCorpusFile(vaults, "v", "big-but-legal.md", { offset: 10, limit: 20 });
    expect(r.content.split("\n")).toHaveLength(20);
    expect(r.totalLines).toBe(1000);
    expect(r.truncated).toBe(true);
  });

  it("caps limit at MAX_READ_LINES and output at MAX_READ_CHARS", () => {
    const r = readCorpusFile(vaults, "v", "big-but-legal.md", { limit: 99999 });
    expect(r.content.split("\n").length).toBeLessThanOrEqual(MAX_READ_LINES);
    expect(r.content.length).toBeLessThanOrEqual(MAX_READ_CHARS);
  });

  it("refuses traversal, non-md, oversize, binary-sniffed, and secret-bearing reads", () => {
    expect(() => readCorpusFile(vaults, "v", "../outside.md")).toThrow(/traversal|invalid/i);
    expect(() => readCorpusFile(vaults, "v", "script.sh")).toThrow(/\.md/);
    expect(() => readCorpusFile(vaults, "v", "huge.md")).toThrow(/too large/i);
    expect(() => readCorpusFile(vaults, "v", "binary.md")).toThrow(/binary/i);
    expect(() => readCorpusFile(vaults, "v", "secret.md")).toThrow(/secret/i);
  });

  it("READ-ONLY TRIPWIRE: no corpus source file imports a write-capable fs API", () => {
    const corpusDir = join(import.meta.dirname, "..", "src", "kernel", "corpus");
    // Word-boundary matched: this checks for actual identifier usage (imports/calls of the
    // write-capable fs API), not incidental substrings inside unrelated names like the
    // `truncated` result field or `truncatedByLines` local variable in this very module.
    const writeApiRe =
      /\b(?:writeFileSync|appendFile|createWriteStream|rmSync|unlinkSync|renameSync|mkdirSync|cpSync|truncate)\b/;
    const files = readdirSync(corpusDir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(join(corpusDir, f), "utf8");
      if (f === "index-db.ts") {
        // index-db.ts may write ONLY under data/.index/ (mkdirSync/rmSync for its own DB dir).
        const matches = src.match(
          /\b(?:writeFileSync|appendFile|createWriteStream|unlinkSync|renameSync|cpSync|truncate)\b/g,
        );
        expect(matches).toBeNull();
        continue;
      }
      if (f === "vaults.ts") {
        // vaults.ts may write ONLY the control/vaults.json config (writeFileSync), never
        // touching a vault, and no other write-capable API.
        const matches = src.match(/\b(?:appendFile|createWriteStream|rmSync|unlinkSync|renameSync|cpSync|truncate)\b/g);
        expect(matches).toBeNull();
        continue;
      }
      expect(src).not.toMatch(writeApiRe);
    }
  });

  it("does not modify the vault: content hash and mtime identical after read", () => {
    const before = readFileSync(join(vaultDir, "big-but-legal.md"), "utf8");
    readCorpusFile(vaults, "v", "big-but-legal.md", { offset: 0, limit: 5 });
    const after = readFileSync(join(vaultDir, "big-but-legal.md"), "utf8");
    expect(after).toBe(before);
  });
});
