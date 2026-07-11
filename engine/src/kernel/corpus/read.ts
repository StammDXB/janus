// engine/src/kernel/corpus/read.ts
//
// Bounded read-only vault reader — the ONLY way corpus file content leaves
// disk verbatim. Traversal-guarded (via resolveVaultPath, the T3 chokepoint),
// size-bounded, binary-sniffed, and secret-gated. Read-only: opens with
// openSync(p, "r") (O_RDONLY) and imports no write-capable fs API.

import { closeSync, openSync, readSync, statSync } from "node:fs";
import type { VaultConfig } from "./vaults.js";
import { resolveVaultPath } from "./vaults.js";
import { containsSecret } from "../memory/gate.js";

export interface CorpusReadResult {
  vault: string;
  relPath: string;
  content: string;
  totalLines: number;
  offset: number;
  limit: number;
  truncated: boolean;
}

export const MAX_READ_BYTES = 2 * 1024 * 1024;
export const MAX_READ_LINES = 500;
export const MAX_READ_CHARS = 40_000;
const DEFAULT_LIMIT = 200;
const SNIFF_BYTES = 8 * 1024;

/** Reads up to SNIFF_BYTES from an already-open fd and returns true if it contains a NUL byte. */
function sniffBinary(fd: number): boolean {
  const buf = Buffer.alloc(SNIFF_BYTES);
  const bytesRead = readSync(fd, buf, 0, SNIFF_BYTES, 0);
  return buf.subarray(0, bytesRead).includes(0);
}

export function readCorpusFile(
  vaults: VaultConfig[],
  vaultName: string,
  relPath: string,
  opts?: { offset?: number; limit?: number },
): CorpusReadResult {
  if (!relPath.endsWith(".md")) {
    throw new Error(`invalid path: only .md files can be read (${relPath})`);
  }
  const absPath = resolveVaultPath(vaults, vaultName, relPath);

  const st = statSync(absPath);
  if (st.size > MAX_READ_BYTES) {
    throw new Error(`file too large to read: ${relPath} (${st.size} bytes > ${MAX_READ_BYTES})`);
  }

  const offset = Math.max(0, opts?.offset ?? 0);
  const limit = Math.min(Math.max(1, opts?.limit ?? DEFAULT_LIMIT), MAX_READ_LINES);

  const fd = openSync(absPath, "r");
  let raw: string;
  try {
    if (sniffBinary(fd)) {
      throw new Error(`refusing to read binary file: ${relPath}`);
    }
    const buf = Buffer.alloc(st.size);
    readSync(fd, buf, 0, st.size, 0);
    raw = buf.toString("utf8");
  } finally {
    closeSync(fd);
  }

  const allLines = raw.split("\n");
  const totalLines = allLines.length;
  const slice = allLines.slice(offset, offset + limit);
  let content = slice.join("\n");
  const truncatedByLines = offset + limit < totalLines || offset > 0;
  let truncatedByChars = false;
  if (content.length > MAX_READ_CHARS) {
    content = content.slice(0, MAX_READ_CHARS);
    truncatedByChars = true;
  }

  if (containsSecret(content)) {
    throw new Error(`refusing to return secret-bearing content: ${relPath}`);
  }

  return {
    vault: vaultName,
    relPath,
    content,
    totalLines,
    offset,
    limit,
    truncated: truncatedByLines || truncatedByChars,
  };
}
