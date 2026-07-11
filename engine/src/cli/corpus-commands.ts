// engine/src/cli/corpus-commands.ts
// T9 — operator-side corpus plumbing: `janus vault add|list`, `janus ingest`,
// `janus corpus search`. Registered onto the main program from janus.ts (which
// is already over the file-size limit; these live here rather than growing it).
//
// No model call anywhere in this file: mounting, ingesting and searching are
// all deterministic. Every action delegates straight to a kernel function.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import { resolveDataRoot } from "../config/paths.js";
import { resolveRealm, type Realm } from "../kernel/realm.js";
import { withLock } from "../kernel/control/lock.js";
import { appendLedger } from "../kernel/control/ledger.js";
import { readVaultsChecked, writeVaults, type VaultConfig } from "../kernel/corpus/vaults.js";
import { corpusIndexPath, reindexCorpus, searchCorpus } from "../kernel/corpus/index-db.js";

const VAULT_REALMS = ["business", "personal", "shared"];
const DEFAULT_SEARCH_LIMIT = 8;

// `vault add --realm` accepts "shared" (it is a storage scope), so it uses plain
// string validation, NOT resolveRealm — which rejects "shared" by design.
function parseVaultRealm(input: string): Realm {
  if (!VAULT_REALMS.includes(input)) {
    throw new Error(`invalid realm: ${input} (expected ${VAULT_REALMS.join(" | ")})`);
  }
  return input as Realm;
}

function fail(err: unknown): void {
  console.log(`error: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
}

function registerVaultCommands(program: Command): void {
  const vault = program.command("vault").description("mount read-only document vaults Janus can search");

  vault.command("add")
    .description("mount a directory as a read-only vault")
    .argument("<name>", "vault name (lowercase slug)")
    .argument("<path>", "absolute or relative path to the directory")
    .requiredOption("--realm <realm>", "business | personal | shared")
    .option("--data <path>", "data root")
    .action(async (name: string, path: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      try {
        const realm = parseVaultRealm(opts.realm);
        const entry: VaultConfig = { name, path: resolve(path), realm, readonly: true };
        await withLock(dataRoot, "cli:vault-add", now, async () => {
          const others = readVaultsChecked(dataRoot).vaults.filter((v) => v.name !== name);
          writeVaults(dataRoot, [...others, entry]);
          appendLedger(dataRoot, { type: "vault-mounted", detail: name, autonomyLevel: "OPERATOR" }, now);
        });
        console.log(`vault: mounted "${name}" (read-only, realm ${entry.realm}) — run: janus ingest`);
      } catch (err) {
        fail(err);
      }
    });

  vault.command("list")
    .description("list mounted vaults")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const { vaults, skipped } = readVaultsChecked(dataRoot);
      if (vaults.length === 0 && skipped.length === 0) {
        console.log("(no vaults mounted — add one with: janus vault add <name> <path> --realm business)");
        return;
      }
      for (const v of vaults) console.log(`${v.name}  ${v.realm}  ${v.path}`);
      for (const s of skipped) console.log(`${s.name}  UNAVAILABLE (${s.reason})  ${s.path}`);
    });
}

function registerIngestCommand(program: Command): void {
  program.command("ingest")
    .description("rebuild the derived corpus index from every mounted vault")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const { vaults, skipped } = readVaultsChecked(dataRoot);
      for (const s of skipped) console.log(`warning: skipping vault "${s.name}" — ${s.reason} (${s.path})`);
      if (vaults.length === 0) {
        console.log("ingest: no vaults mounted — add one with: janus vault add <name> <path> --realm business");
        return;
      }
      try {
        const r = await withLock(dataRoot, "cli:ingest", now, async () => reindexCorpus(dataRoot, vaults));
        console.log(
          `ingest: ${r.files} files, ${r.chunks} chunks ` +
          `(${r.secretsSkipped} secret-bearing skipped, ${r.skippedFiles} unreadable) in ${r.ms}ms`,
        );
        appendLedger(
          dataRoot,
          { type: "corpus-ingested", detail: `${r.files} files`, autonomyLevel: "OPERATOR" },
          now,
        );
      } catch (err) {
        fail(err);
      }
    });
}

function registerCorpusSearchCommand(program: Command): void {
  const corpus = program.command("corpus").description("query the mounted document vaults");

  corpus.command("search")
    .description("search the corpus index (deterministic — no model call)")
    .argument("<query...>", "search terms")
    .option("--realm <realm>", "business | personal", "business")
    .option("--limit <n>", "max hits", String(DEFAULT_SEARCH_LIMIT))
    .option("--data <path>", "data root")
    .action((queryParts: string[], opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      try {
        const realm = resolveRealm(opts.realm);
        if (!existsSync(corpusIndexPath(dataRoot))) {
          console.log("corpus index not built — run: janus ingest");
          return;
        }
        const limit = Number(opts.limit);
        if (!Number.isInteger(limit) || limit < 1) throw new Error(`invalid --limit: ${opts.limit}`);
        const hits = searchCorpus(dataRoot, realm, queryParts.join(" "), limit);
        if (hits.length === 0) { console.log("(no hits)"); return; }
        for (const h of hits) {
          const heading = h.heading ? `  [${h.heading}]` : "";
          console.log(`${h.vault}/${h.relPath}:${h.startLine}${heading}  ${h.snippet}`);
        }
      } catch (err) {
        fail(err);
      }
    });
}

export function registerCorpusCommands(program: Command): void {
  registerVaultCommands(program);
  registerIngestCommand(program);
  registerCorpusSearchCommand(program);
}
