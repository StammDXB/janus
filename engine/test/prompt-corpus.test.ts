// engine/test/prompt-corpus.test.ts
// T10 — each chat turn must ground itself on the operator's real files: top
// corpus hits for the query go into the system prompt, and the prompt names the
// mounted vaults so the model knows corpus.search / corpus.read exist.
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { buildSystemPrompt } from "../src/kernel/prompt.js";
import { writeVaults } from "../src/kernel/corpus/vaults.js";
import { reindexCorpus } from "../src/kernel/corpus/index-db.js";

const NOW = "2026-07-11T10:00:00Z";

describe("buildSystemPrompt — corpus grounding", () => {
  let dir: string;
  let vaultDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-prompt-corpus-"));
    initData(dir);
    vaultDir = mkdtempSync(join(tmpdir(), "prompt-corpus-vault-"));
    writeFileSync(
      join(vaultDir, "nara.md"),
      "# Nara Reopening\n\n## Pricing\n\nSonara camp dinner pricing is AED 700 per guest.\n",
      "utf8",
    );
  });

  function mountAndIngest(realm: "business" | "personal" | "shared" = "business"): void {
    const vaults = [{ name: "core", path: vaultDir, realm, readonly: true as const }];
    writeVaults(dir, vaults);
    reindexCorpus(dir, vaults);
  }

  it("injects top corpus hits for the query into the system prompt", () => {
    mountAndIngest();
    const p = buildSystemPrompt(dir, "business", "what is sonara dinner pricing", NOW);
    expect(p).toContain("## Possibly relevant files");
    expect(p).toContain("nara.md");
    expect(p).toContain("corpus.read");
  });

  it("omits the corpus section entirely when no vaults are mounted", () => {
    const p = buildSystemPrompt(dir, "business", "anything", NOW);
    expect(p).not.toContain("## Possibly relevant files");
    expect(p).not.toContain('vault "core"');
  });

  it("names mounted vaults in the prompt even when the query has no hits", () => {
    mountAndIngest();
    const p = buildSystemPrompt(dir, "business", "zzzz nothing matches this", NOW);
    expect(p).toContain('vault "core"');
    expect(p).toContain("corpus.search");
    expect(p).not.toContain("## Possibly relevant files");
  });

  it("does not leak a personal-realm vault into a business-realm prompt", () => {
    mountAndIngest("personal");
    const p = buildSystemPrompt(dir, "business", "what is sonara dinner pricing", NOW);
    expect(p).not.toContain("## Possibly relevant files");
    expect(p).not.toContain("nara.md");
  });

  it("never throws when the index is missing or the vault has vanished", () => {
    writeVaults(dir, [{ name: "core", path: vaultDir, realm: "business", readonly: true }]);
    // mounted, but never ingested → no corpus.db
    expect(() => buildSystemPrompt(dir, "business", "pricing", NOW)).not.toThrow();
    // and now the mount itself disappears
    rmSync(vaultDir, { recursive: true, force: true });
    expect(() => buildSystemPrompt(dir, "business", "pricing", NOW)).not.toThrow();
  });
});
