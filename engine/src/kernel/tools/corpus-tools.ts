// engine/src/kernel/tools/corpus-tools.ts
// corpus.search and corpus.read — Janus's first file-access tools. Both
// "read" autonomy: they never write. All content flows through the T3
// traversal chokepoint (resolveVaultPath, via readCorpusFile) and the T6
// FTS5 index (searchCorpus) — no other path into vault content exists here.

import { existsSync } from "node:fs";
import type { Tool, ToolCtx, ToolResult } from "./types.js";
import { readVaults } from "../corpus/vaults.js";
import { corpusIndexPath, searchCorpus } from "../corpus/index-db.js";
import { readCorpusFile } from "../corpus/read.js";
import { wrapUntrusted } from "../agent/quarantine.js";

const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 20;

function wrapError(name: string, e: unknown): ToolResult {
  return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
}

// ---------------------------------------------------------------------------
// corpus.search
// ---------------------------------------------------------------------------

export const corpusSearchTool: Tool = {
  name: "corpus.search",
  description:
    "Search the operator's mounted document vaults (their real notes and project files) for passages matching a query. Returns snippets with vault/path — follow up with corpus.read for full context.",
  autonomy: "read",
  validate(args) {
    if (typeof args !== "object" || args === null) {
      return { ok: false, error: "args must be an object" };
    }
    const { query, limit } = args as Record<string, unknown>;
    if (typeof query !== "string" || query.trim() === "") {
      return { ok: false, error: "args.query must be a non-empty string" };
    }
    if (limit !== undefined) {
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
        return { ok: false, error: `args.limit must be an integer between 1 and ${MAX_SEARCH_LIMIT}` };
      }
    }
    return { ok: true, args: { query, limit: limit ?? DEFAULT_SEARCH_LIMIT } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const hits = searchCorpus(ctx.dataRoot, ctx.realm, args.query, args.limit);
      if (hits.length === 0 && !existsSync(corpusIndexPath(ctx.dataRoot))) {
        return { ok: false, error: "corpus index not built — run: janus ingest" };
      }
      // Fence each snippet: search is the PRIMARY untrusted-content vector into
      // the model (the model searches far more often than it reads full files).
      // A poisoned vault doc's injected instruction reaches the model verbatim
      // through a hit's snippet otherwise. Path/heading are our own metadata and
      // stay plain; only the vault-derived snippet body is fenced as DATA.
      const fencedHits = hits.map((h) => ({
        ...h,
        snippet: wrapUntrusted(`${h.vault}/${h.relPath}`, h.snippet),
      }));
      return { ok: true, data: { hits: fencedHits } };
    } catch (e) {
      return wrapError("corpus.search", e);
    }
  },
};

// ---------------------------------------------------------------------------
// corpus.read
// ---------------------------------------------------------------------------

export const corpusReadTool: Tool = {
  name: "corpus.read",
  description:
    "Read a bounded slice of a file inside a mounted vault (read-only). Use vault + relative path from a corpus.search hit.",
  autonomy: "read",
  validate(args) {
    if (typeof args !== "object" || args === null) {
      return { ok: false, error: "args must be an object" };
    }
    const { vault, path, offset, limit } = args as Record<string, unknown>;
    if (typeof vault !== "string" || vault.trim() === "") {
      return { ok: false, error: "args.vault must be a non-empty string" };
    }
    if (typeof path !== "string" || path.trim() === "") {
      return { ok: false, error: "args.path must be a non-empty string" };
    }
    if (offset !== undefined && (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0)) {
      return { ok: false, error: "args.offset must be a non-negative integer" };
    }
    if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 500)) {
      return { ok: false, error: "args.limit must be an integer between 1 and 500" };
    }
    return { ok: true, args: { vault, path, offset, limit } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const vaults = readVaults(ctx.dataRoot);
      const result = readCorpusFile(vaults, args.vault, args.path, {
        offset: args.offset,
        limit: args.limit,
      });
      // S7 quarantine (§1.1): vault documents are untrusted content from the
      // model's perspective (the operator did not write every word in every
      // note as an instruction to the agent) — fence it at this tool-result
      // boundary, the same chokepoint web.fetch uses.
      const fenced = wrapUntrusted(`${args.vault}:${args.path}`, result.content);
      return { ok: true, data: { ...result, content: fenced } };
    } catch (e) {
      return wrapError("corpus.read", e);
    }
  },
};

export const CORPUS_TOOLS: Tool[] = [corpusSearchTool, corpusReadTool];
