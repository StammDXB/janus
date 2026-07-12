// engine/test/tools-corpus.test.ts
// TDD: tests written BEFORE corpus-tools.ts exists.
// Covers: corpus.search, corpus.read — the tool-layer wrapping of T6 (index)
// and T7 (reader), following tools-handlers.test.ts conventions.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { V1_TOOLS } from "../src/kernel/tools/handlers.js";
import type { ToolCtx } from "../src/kernel/tools/types.js";
import { initData } from "../src/cli/init.js";
import { readVaults, writeVaults } from "../src/kernel/corpus/vaults.js";
import type { VaultConfig } from "../src/kernel/corpus/vaults.js";
import { reindexCorpus } from "../src/kernel/corpus/index-db.js";
import { isFenced } from "../src/kernel/agent/quarantine.js";

const NOW = "2026-07-11T00:00:00Z";

function tmp(): string {
  return mkdtempSync(join(tmpdir(), "janus-tools-corpus-"));
}

function makeCtx(dataRoot: string): ToolCtx {
  return { dataRoot, realm: "business", now: NOW };
}

function findTool(name: string) {
  const t = V1_TOOLS.find((t) => t.name === name);
  if (!t) throw new Error(`Tool not found in V1_TOOLS: ${name}`);
  return t;
}

describe("corpus.search / corpus.read tools", () => {
  let dataRoot: string;
  let vaultDir: string;

  beforeEach(() => {
    dataRoot = tmp();
    initData(dataRoot);
    vaultDir = mkdtempSync(join(tmpdir(), "tools-corpus-vault-"));
    writeFileSync(
      join(vaultDir, "nara.md"),
      "# Nara Reopening\n## Pricing\nSonara camp dinner pricing is AED 700",
      "utf8",
    );
    const vaults: VaultConfig[] = [{ name: "core", path: vaultDir, realm: "business", readonly: true }];
    writeVaults(dataRoot, vaults);
  });

  afterEach(() => {
    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(vaultDir, { recursive: true, force: true });
  });

  it("corpus.search returns hits after ingest, via validate+handler", async () => {
    reindexCorpus(dataRoot, readVaults(dataRoot));
    const tool = findTool("corpus.search");
    const v = tool.validate({ query: "sonara pricing" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await tool.handler(v.args, makeCtx(dataRoot));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as { hits: { relPath: string }[] };
    expect(data.hits[0].relPath).toBe("nara.md");
  });

  it("corpus.search with no index returns ok:false telling the operator to run janus ingest", async () => {
    const tool = findTool("corpus.search");
    const v = tool.validate({ query: "anything" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await tool.handler(v.args, makeCtx(dataRoot));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/janus ingest/);
  });

  it("corpus.read returns a bounded slice and refuses traversal as a ToolResult error (never throws)", async () => {
    const readTool = findTool("corpus.read");
    const v = readTool.validate({ vault: "core", path: "../etc/passwd" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await readTool.handler(v.args, makeCtx(dataRoot));
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/traversal|invalid/i);
  });

  it("corpus.read returns a bounded slice for a real file", async () => {
    const readTool = findTool("corpus.read");
    const v = readTool.validate({ vault: "core", path: "nara.md" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await readTool.handler(v.args, makeCtx(dataRoot));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as { content: string; relPath: string };
    expect(data.relPath).toBe("nara.md");
    expect(data.content).toContain("AED 700");
  });

  it("corpus.read fences its returned content (S7 quarantine) while preserving the file body", async () => {
    const readTool = findTool("corpus.read");
    const v = readTool.validate({ vault: "core", path: "nara.md" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const res = await readTool.handler(v.args, makeCtx(dataRoot));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const data = res.data as { content: string };
    expect(isFenced(data.content)).toBe(true);
    expect(data.content).toContain("AED 700");
  });

  it("both tools are registered in V1_TOOLS with autonomy read", () => {
    expect(
      V1_TOOLS.filter((t) => t.name.startsWith("corpus.")).map((t) => t.autonomy),
    ).toEqual(["read", "read"]);
  });
});
