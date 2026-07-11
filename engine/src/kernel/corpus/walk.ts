// engine/src/kernel/corpus/walk.ts
//
// Deterministic vault walker: enumerates every indexable .md file in a
// vault, skipping junk directories, symlinks (files AND dirs — layer 2 of
// the symlink-escape defense; resolveVaultPath is layer 1), and size bombs.
// Read-only: no write-capable fs API is imported here.

import { readdirSync, lstatSync } from "node:fs";
import { join } from "node:path";

export interface WalkedFile {
  relPath: string;
  absPath: string;
  size: number;
  mtimeMs: number;
}

export const DEFAULT_EXCLUDES: readonly string[] = [
  "node_modules",
  ".git",
  ".worktrees",
  ".obsidian",
  "dist",
  "coverage",
];

export const MAX_FILE_BYTES = 512 * 1024;

function shouldSkipDir(name: string, excludes: Set<string>): boolean {
  return name.startsWith(".") || excludes.has(name);
}

function walkDir(dir: string, root: string, excludes: Set<string>, out: WalkedFile[]): void {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const absPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (shouldSkipDir(entry.name, excludes)) continue;
      walkDir(absPath, root, excludes, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (entry.name.startsWith(".")) continue;
    if (!entry.name.endsWith(".md")) continue;
    const st = lstatSync(absPath);
    if (st.size > MAX_FILE_BYTES) continue;
    const relPath = absPath.slice(root.length + 1).split("\\").join("/");
    out.push({ relPath, absPath, size: st.size, mtimeMs: st.mtimeMs });
  }
}

export function walkVault(vaultRoot: string, extraExcludes: string[] = []): WalkedFile[] {
  const excludes = new Set<string>([...DEFAULT_EXCLUDES, ...extraExcludes]);
  const out: WalkedFile[] = [];
  walkDir(vaultRoot, vaultRoot, excludes, out);
  return [...out].sort((a, b) => (a.relPath < b.relPath ? -1 : a.relPath > b.relPath ? 1 : 0));
}
