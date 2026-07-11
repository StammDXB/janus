// engine/test/cli-corpus.test.ts
// T9 — operator-side plumbing: mount a vault, build the derived index under the
// write lock, and verify retrieval deterministically (no model call anywhere).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildProgram } from "../src/cli/janus.js";
import { initData } from "../src/cli/init.js";
import { readVaults } from "../src/kernel/corpus/vaults.js";
import { corpusIndexPath } from "../src/kernel/corpus/index-db.js";

async function run(args: string[]): Promise<string> {
  const out: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((m?: unknown) => { out.push(String(m)); });
  try {
    await buildProgram().parseAsync(["node", "janus", ...args]);
  } finally {
    spy.mockRestore();
  }
  return out.join("\n");
}

describe("janus vault / ingest / corpus search", () => {
  let dir: string;
  let vaultDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "janus-cli-corpus-"));
    initData(dir);
    vaultDir = mkdtempSync(join(tmpdir(), "cli-corpus-vault-"));
    writeFileSync(
      join(vaultDir, "nara.md"),
      "# Nara Reopening\n\n## Pricing\n\nSonara camp dinner pricing is AED 700 per guest.\n",
      "utf8",
    );
  });

  it("registers the vault group, ingest, and corpus search", () => {
    const program = buildProgram();
    const names = program.commands.map((c) => c.name());
    expect(names).toContain("vault");
    expect(names).toContain("ingest");
    expect(names).toContain("corpus");
    const vault = program.commands.find((c) => c.name() === "vault");
    expect(vault!.commands.map((c) => c.name()).sort()).toEqual(["add", "list"]);
    const corpus = program.commands.find((c) => c.name() === "corpus");
    expect(corpus!.commands.map((c) => c.name())).toContain("search");
  });

  it("vault add validates and persists; vault list shows it", async () => {
    const added = await run(["vault", "add", "core", vaultDir, "--realm", "business", "--data", dir]);
    expect(added).toContain('mounted "core"');
    expect(added).toContain("read-only");

    const vaults = readVaults(dir);
    expect(vaults).toHaveLength(1);
    expect(vaults[0]).toMatchObject({ name: "core", path: vaultDir, realm: "business", readonly: true });

    const listed = await run(["vault", "list", "--data", dir]);
    expect(listed).toContain("core");
    expect(listed).toContain("business");
    expect(listed).toContain(vaultDir);
  });

  it("vault add rejects a nonexistent path and exits non-zero", async () => {
    const saved = process.exitCode;
    try {
      process.exitCode = 0;
      const out = await run(["vault", "add", "core", join(vaultDir, "nope"), "--realm", "business", "--data", dir]);
      expect(out).toContain("error:");
      expect(process.exitCode).toBe(1);
      expect(readVaults(dir)).toEqual([]);
    } finally {
      process.exitCode = saved;
    }
  });

  it("vault add rejects an invalid realm and exits non-zero", async () => {
    const saved = process.exitCode;
    try {
      process.exitCode = 0;
      const out = await run(["vault", "add", "core", vaultDir, "--realm", "not-a-realm", "--data", dir]);
      expect(out).toContain("error:");
      expect(process.exitCode).toBe(1);
    } finally {
      process.exitCode = saved;
    }
  });

  it("vault add re-mounting the same name replaces the entry (no duplicates)", async () => {
    await run(["vault", "add", "core", vaultDir, "--realm", "business", "--data", dir]);
    await run(["vault", "add", "core", vaultDir, "--realm", "shared", "--data", dir]);
    const vaults = readVaults(dir);
    expect(vaults).toHaveLength(1);
    expect(vaults[0].realm).toBe("shared");
  });

  it("vault list flags a mount that is no longer available instead of dying", async () => {
    const gone = mkdtempSync(join(tmpdir(), "cli-corpus-gone-"));
    await run(["vault", "add", "gone", gone, "--realm", "business", "--data", dir]);
    rmSync(gone, { recursive: true, force: true });
    const listed = await run(["vault", "list", "--data", dir]);
    expect(listed.toLowerCase()).toContain("unavailable");
    expect(listed).toContain("gone");
  });

  it("ingest builds corpus.db and reports files/chunks", async () => {
    await run(["vault", "add", "core", vaultDir, "--realm", "business", "--data", dir]);
    const out = await run(["ingest", "--data", dir]);
    expect(out).toMatch(/ingest: \d+ files, \d+ chunks/);
    expect(existsSync(corpusIndexPath(dir))).toBe(true);
  });

  it("ingest with no vaults mounted says so", async () => {
    const out = await run(["ingest", "--data", dir]);
    expect(out.toLowerCase()).toContain("no vaults");
  });

  it("corpus search prints hits with vault/path, line and snippet", async () => {
    await run(["vault", "add", "core", vaultDir, "--realm", "business", "--data", dir]);
    await run(["ingest", "--data", dir]);
    const out = await run(["corpus", "search", "sonara", "dinner", "pricing", "--data", dir]);
    expect(out).toContain("nara.md");
    expect(out).toContain("core/");
    expect(out).toContain("AED 700");
  });

  it("corpus search on an unbuilt index tells the operator to ingest", async () => {
    const out = await run(["corpus", "search", "anything", "--data", dir]);
    expect(out).toContain("janus ingest");
  });
});
