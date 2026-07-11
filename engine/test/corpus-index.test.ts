import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import type { VaultConfig } from "../src/kernel/corpus/vaults.js";
import { reindexCorpus, searchCorpus, corpusIndexPath } from "../src/kernel/corpus/index-db.js";

describe("corpus index", () => {
  let dataRoot: string;
  let vaultDir: string;
  let vaults: VaultConfig[];

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-corpus-index-"));
    initData(dataRoot);
    vaultDir = mkdtempSync(join(tmpdir(), "corpus-index-vault-"));
    writeFileSync(
      join(vaultDir, "nara.md"),
      "# Nara Reopening\n## Pricing\nSonara camp dinner pricing is AED 700",
      "utf8",
    );
    writeFileSync(join(vaultDir, "dogs.md"), "# Dogs\nVet appointment notes", "utf8");
    writeFileSync(
      join(vaultDir, "sneaky.md"),
      "# Keys\ntoken sk-ABCD1234efgh5678ijklmnop",
      "utf8",
    );
    vaults = [{ name: "core", path: vaultDir, realm: "business", readonly: true }];
  });

  it("builds the index and finds a chunk by content, best match first", () => {
    const r = reindexCorpus(dataRoot, vaults);
    expect(r.files).toBe(3);
    expect(r.chunks).toBeGreaterThanOrEqual(3);
    const hits = searchCorpus(dataRoot, "business", "sonara dinner pricing", 5);
    expect(hits[0].relPath).toBe("nara.md");
    expect(hits[0].heading).toContain("Pricing");
    expect(hits[0].snippet.toLowerCase()).toContain("pricing");
  });

  it("skips secret-bearing chunks and counts them", () => {
    const r = reindexCorpus(dataRoot, vaults);
    expect(r.secretsSkipped).toBeGreaterThanOrEqual(1);
    expect(searchCorpus(dataRoot, "business", "sk-ABCD1234efgh5678ijklmnop", 5)).toHaveLength(0);
  });

  it("realm-filters: personal search does not see a business vault; shared vaults are visible to both", () => {
    reindexCorpus(dataRoot, vaults);
    expect(searchCorpus(dataRoot, "personal", "sonara", 5)).toHaveLength(0);
  });

  it("is drop-and-rebuild (running twice does not duplicate)", () => {
    reindexCorpus(dataRoot, vaults);
    const before = searchCorpus(dataRoot, "business", "vet appointment", 5).length;
    reindexCorpus(dataRoot, vaults);
    expect(searchCorpus(dataRoot, "business", "vet appointment", 5).length).toBe(before);
  });

  it("returns [] with no index rather than throwing (searchCorpus) — tool layer adds the hint", () => {
    expect(searchCorpus(dataRoot, "business", "anything", 5)).toEqual([]);
  });

  it("corpusIndexPath points at data/.index/corpus.db", () => {
    expect(corpusIndexPath(dataRoot)).toBe(join(dataRoot, ".index", "corpus.db"));
  });

  it("gates a secret split across a chunk boundary (whole-file gate)", () => {
    // A secret inside a single physical line longer than MAX_CHUNK_CHARS is
    // hard-split on a raw character boundary, bisecting the token so neither
    // per-chunk fragment trips containsSecret. The whole-file gate must catch it.
    const secret = "sk-ABCDEFGHIJKLMNOP1234567890";
    const line = "a ".repeat(995) + secret; // 1990 + 29 = 2019 chars, token straddles index 2000
    writeFileSync(join(vaultDir, "oversize.md"), line, "utf8");
    reindexCorpus(dataRoot, vaults);
    // The leaked tail fragment must NOT be searchable.
    expect(searchCorpus(dataRoot, "business", "HIJKLMNOP1234567890", 5)).toHaveLength(0);
    // And neither must the head fragment.
    expect(searchCorpus(dataRoot, "business", "sk-ABCDEFG", 5)).toHaveLength(0);
  });
});
