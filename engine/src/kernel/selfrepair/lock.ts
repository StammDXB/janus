// engine/src/kernel/selfrepair/lock.ts
//
// Pure functions computing/reading the "protected set" for the self-repair
// change classifier (§1.1 / Delta-3 of the self-repair plan). Shared by the
// build-time generator (engine/scripts/gen-protected-lock.ts) and, later, the
// classifier (T4) which loads the committed lockfile via loadProtectedLock.
//
// computeProtectedSet is deliberately narrow: it does NOT resolve npm-package
// imports, node: builtins, or anything non-relative — only in-repo relative
// specifiers ("./x.js", "../y.js") are followed, because only those can pull a
// new file into the governance closure. Everything else is a leaf.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

export interface ProtectedLock {
  generatedAt: string;
  roots: string[];
  fileList: string[];
  files: Record<string, string>;
  selfHash: string;
}

const GLOB_SUFFIX = "/**";
const SOURCE_FILE_RE = /\.(ts|tsx|mjs)$/;

function toRel(srcRoot: string, absPath: string): string {
  return relative(srcRoot, absPath).split(sep).join("/");
}

function isGlobRoot(entry: string): boolean {
  return entry.endsWith(GLOB_SUFFIX);
}

// Recursively lists every source file (.ts/.tsx/.mjs) under an absolute dir.
// A directory that doesn't exist yet (e.g. engine/boot/ before T11 lands)
// contributes zero files — harmless, not an error.
function collectSourceFilesUnder(absDir: string): string[] {
  if (!existsSync(absDir)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile() && SOURCE_FILE_RE.test(entry.name)) {
        out.push(abs);
      }
    }
  };
  walk(absDir);
  return out;
}

// Extracts every string-literal module specifier from static imports/exports
// and dynamic import() calls. Pure syntactic parse — no type-checking, no
// module resolution — so it never needs a full program/tsconfig.
function extractImportSpecifiers(absFile: string): string[] {
  const text = readFileSync(absFile, "utf8");
  const sourceFile = ts.createSourceFile(absFile, text, ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push((node.arguments[0] as ts.StringLiteral).text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

// Maps a relative specifier as written in NodeNext-style TS source (which
// spells a sibling .ts file's import with a ".js" extension) back to the real
// .ts/.tsx source file, or an index file for a directory specifier. Returns
// undefined for anything non-relative (npm packages, node: builtins) — those
// are never followed.
function resolveRelativeImport(fromFile: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const fromDir = dirname(fromFile);
  const withoutExt = specifier.replace(/\.(js|mjs|cjs)$/, "");
  const candidates = [
    `${withoutExt}.ts`,
    `${withoutExt}.tsx`,
    join(withoutExt, "index.ts"),
  ];
  for (const candidate of candidates) {
    const abs = resolve(fromDir, candidate);
    if (existsSync(abs) && statSync(abs).isFile()) return abs;
  }
  return undefined;
}

// Walks the import graph from a single closure root, adding every reachable
// file's repo-relative (to srcRoot) path into `seen`. Non-TS leaves (e.g. a
// future .mjs boot shim) are recorded but not parsed for imports.
function followClosure(srcRoot: string, absPath: string, seen: Set<string>): void {
  if (!existsSync(absPath) || !statSync(absPath).isFile()) return;
  const rel = toRel(srcRoot, absPath);
  if (seen.has(rel)) return;
  seen.add(rel);
  if (!/\.tsx?$/.test(absPath)) return;
  for (const specifier of extractImportSpecifiers(absPath)) {
    const resolved = resolveRelativeImport(absPath, specifier);
    if (resolved) followClosure(srcRoot, resolved, seen);
  }
}

// Adds every file matched by a root/fileList entry into `seen`. `follow`
// controls whether imports are chased (closure roots) or not (file-level
// entries, per Delta-3(b) — the file itself is protected, its imports stay
// GATED).
function expandEntries(srcRoot: string, entries: string[], follow: boolean, seen: Set<string>): void {
  for (const entry of entries) {
    if (isGlobRoot(entry)) {
      const dir = entry.slice(0, -GLOB_SUFFIX.length);
      for (const abs of collectSourceFilesUnder(resolve(srcRoot, dir))) {
        if (follow) {
          followClosure(srcRoot, abs, seen);
        } else {
          seen.add(toRel(srcRoot, abs));
        }
      }
      continue;
    }
    const abs = resolve(srcRoot, entry);
    if (follow) {
      followClosure(srcRoot, abs, seen);
    } else if (existsSync(abs) && statSync(abs).isFile()) {
      seen.add(toRel(srcRoot, abs));
    }
  }
}

/** repo-relative (to srcRoot), sorted. roots follow imports; fileList does not. */
export function computeProtectedSet(srcRoot: string, roots: string[], fileList: string[]): string[] {
  const seen = new Set<string>();
  // Delta-3(b) / self-repair review finding #3: file-level entries are LEAVES —
  // the file's own bytes are protected, but its imports must NOT be followed.
  // Seed them into `seen` BEFORE expanding the import-following roots so that
  // followClosure's seen-guard stops at a leaf even when a followed root reaches
  // it transitively (e.g. eval/** -> server-core.ts). Expanding roots first would
  // let followClosure chase the leaf's imports before the leaf was ever marked,
  // dragging its whole subtree (the panel presentation graph) into FORBIDDEN.
  expandEntries(srcRoot, fileList, false, seen);
  expandEntries(srcRoot, roots, true, seen);
  return Array.from(seen).sort();
}

// Canonical (key-sorted) JSON serialization so selfHash is stable regardless
// of object key insertion order.
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const body = keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",");
  return `{${body}}`;
}

export interface RenderLockArgs {
  set: string[];
  roots: string[];
  fileList: string[];
  hashFile: (relPath: string) => string;
  generatorPath: string;
  now: string;
}

// Builds the committed ProtectedLock JSON. The lockfile cannot hash its own
// (not-yet-written) bytes, so it lists itself via `selfHash` instead — an
// integrity hash over every other field, computed once and reused as the
// "protected.lock.json" entry in `files`. This is the mechanism Delta-3
// gestures at with "the lockfile lists itself". The generator script IS
// hashed for real (it's a real file on disk), which is what pulls it into
// the closure the classifier trusts.
export function renderLock(args: RenderLockArgs): ProtectedLock {
  const files: Record<string, string> = {};
  for (const relPath of args.set) {
    files[relPath] = args.hashFile(relPath);
  }
  files[args.generatorPath] = args.hashFile(args.generatorPath);

  const roots = [...args.roots].sort();
  const fileList = [...args.fileList].sort();

  // selfHash deliberately excludes `generatedAt`: it is a real wall-clock
  // timestamp that differs on every invocation, and a self-integrity hash
  // that moved on time alone would make `--check` (and "regenerating
  // produces zero git diff") fail on every single build.
  const selfHash = createHash("sha256")
    .update(canonicalJson({ roots, fileList, files }))
    .digest("hex");

  return {
    generatedAt: args.now,
    roots,
    fileList,
    files: { ...files, "protected.lock.json": selfHash },
    selfHash,
  };
}

export class ProtectedLockLoadError extends Error {}

/** Loads engine/protected.lock.json from the committed tree. Fails closed. */
export function loadProtectedLock(repoRoot: string): ProtectedLock {
  const path = join(repoRoot, "engine", "protected.lock.json");
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new ProtectedLockLoadError(`protected.lock.json missing at ${path}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProtectedLockLoadError(`protected.lock.json is not valid JSON at ${path}`);
  }
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as ProtectedLock).selfHash !== "string" ||
    !Array.isArray((parsed as ProtectedLock).roots) ||
    !Array.isArray((parsed as ProtectedLock).fileList) ||
    typeof (parsed as ProtectedLock).files !== "object"
  ) {
    throw new ProtectedLockLoadError(`protected.lock.json is malformed at ${path}`);
  }
  return parsed as ProtectedLock;
}
