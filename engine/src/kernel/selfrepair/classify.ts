// engine/src/kernel/selfrepair/classify.ts
//
// Pure, table-driven change-class classifier for the reactive self-repair
// loop (§1.1 of the self-repair plan). Never touches disk or git — callers
// (T5/T9) supply the parsed raw diff records, the rendered diff text, the
// committed protected.lock.json, and the freshly recomputed candidate
// closure. Evaluation order is fixed and load-bearing: Tier 0 (hard-reject)
// beats FORBIDDEN beats out-of-scope beats GATED — "worst tier wins" across
// every record in the diff, not just the first one touched.
import type { RawDiffRecord } from "../control/worktree.js";
import type { ProtectedLock } from "./lock.js";

export type EngineTier = "hard-reject" | "forbidden" | "gated";

export interface EngineClassification {
  tier: EngineTier | "refused";
  reasons: string[];
  files: string[];
}

export interface ClassifyEngineDiffArgs {
  records: RawDiffRecord[];
  diffText: string;
  lock: ProtectedLock;
  candidateClosure: string[];
}

// Build-chain / install-chain config files a self-repair agent must never
// touch, matched by basename at any nesting depth (Tier 0).
const TIER0_BASENAMES = new Set([
  "package.json",
  "package-lock.json",
  ".npmrc",
  ".gitattributes",
  ".gitignore",
  "install.sh",
  "uninstall.sh",
]);
const TSCONFIG_BASENAME_RE = /^tsconfig.*\.json$/;
const TIER0_EXACT_PATHS = new Set(["engine/vitest.config.ts"]);
const ENGINE_BOOT_PREFIX = "engine/boot/";

const PROTECTED_LOCK_PATH = "engine/protected.lock.json";
const PROTECTED_LOCK_SELF_KEY = "protected.lock.json";

function normalizePath(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  return slashed.startsWith("./") ? slashed.slice(2) : slashed;
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

function isBuildChainPath(path: string): boolean {
  const base = basename(path);
  return TIER0_BASENAMES.has(base) || TSCONFIG_BASENAME_RE.test(base) || TIER0_EXACT_PATHS.has(path);
}

function isBootPath(path: string): boolean {
  return path.startsWith(ENGINE_BOOT_PREFIX);
}

// Both modes present (not the git raw "000000" absent-mode sentinel) and
// different — an exec-bit flip or other mode change on an existing file.
function isModeFlip(record: RawDiffRecord): boolean {
  const isAbsent = (mode: string) => mode === "000000" || mode === "0";
  return !isAbsent(record.oldMode) && !isAbsent(record.newMode) && record.oldMode !== record.newMode;
}

function isSymlink(record: RawDiffRecord): boolean {
  return record.newMode === "120000";
}

// Crude but sufficient for the classifier's purpose: a source path is never
// allowed to render as a binary diff. Per-file hunk splitting is not needed
// here — a `Binary files ... differ` line anywhere in the diff alongside the
// changed path is proof enough to refuse.
function hasBinaryChangeOnSourcePath(diffText: string, paths: string[]): boolean {
  if (!diffText.includes("Binary files")) return false;
  return paths.some((p) => diffText.includes(p));
}

function isInEngineScope(path: string): boolean {
  return path.startsWith("engine/src/") || path.startsWith("engine/test/");
}

// The closure shape the classifier trusts: every key in the lockfile's
// `files` map except the self-referential "protected.lock.json" integrity
// entry (Delta-3's "lockfile lists itself" mechanism — see lock.ts).
function expectedClosure(lock: ProtectedLock): string[] {
  return Object.keys(lock.files)
    .filter((k) => k !== PROTECTED_LOCK_SELF_KEY)
    .sort();
}

function sameSet(a: string[], b: string[]): boolean {
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return JSON.stringify(sortedA) === JSON.stringify(sortedB);
}

export function classifyEngineDiff(args: ClassifyEngineDiffArgs): EngineClassification {
  const { records, diffText, lock, candidateClosure } = args;
  const files = records.map((r) => normalizePath(r.path));

  if (records.length === 0) {
    return { tier: "refused", reasons: ["no changes to classify"], files: [] };
  }

  const tier0Reasons: string[] = [];
  for (const record of records) {
    const path = normalizePath(record.path);
    if (isSymlink(record)) tier0Reasons.push(`symlink changed: ${path}`);
    if (isModeFlip(record)) tier0Reasons.push(`mode flip (${record.oldMode}->${record.newMode}): ${path}`);
    if (isBuildChainPath(path)) tier0Reasons.push(`build-chain file changed: ${path}`);
    if (isBootPath(path)) tier0Reasons.push(`boot-directory file changed: ${path}`);
  }
  if (hasBinaryChangeOnSourcePath(diffText, files)) {
    tier0Reasons.push("binary diff detected on a source path");
  }
  if (tier0Reasons.length > 0) {
    return { tier: "hard-reject", reasons: tier0Reasons, files };
  }

  const forbiddenReasons: string[] = [];
  const protectedFiles = new Set(expectedClosure(lock));
  for (const record of records) {
    const path = normalizePath(record.path);
    if (path === PROTECTED_LOCK_PATH) {
      forbiddenReasons.push(`protected.lock.json is self-protected: ${path}`);
      continue;
    }
    if (protectedFiles.has(path)) {
      forbiddenReasons.push(`protected file: ${path}`);
    }
  }
  if (!sameSet(candidateClosure, expectedClosure(lock))) {
    forbiddenReasons.push("closure shape mismatch: candidate closure differs from protected.lock.json");
  }
  if (forbiddenReasons.length > 0) {
    return { tier: "forbidden", reasons: forbiddenReasons, files };
  }

  const scopeReasons: string[] = [];
  for (const record of records) {
    const path = normalizePath(record.path);
    if (!isInEngineScope(path)) {
      scopeReasons.push(`out-of-scope for engine self-repair: ${path}`);
    }
  }
  if (scopeReasons.length > 0) {
    return { tier: "refused", reasons: scopeReasons, files };
  }

  return { tier: "gated", reasons: [], files };
}
