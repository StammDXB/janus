#!/usr/bin/env node
// engine/scripts/gen-protected-lock.ts
//
// Deterministic build step: recomputes the self-repair "protected set"
// (§1.1 / Delta-3 of the self-repair plan — governance-spine import closure
// union file-level surface list) and writes engine/protected.lock.json.
//
// Wired into `npm run build` as:
//   tsc -p tsconfig.json && tsx scripts/gen-protected-lock.ts --check
// `--check` fails (non-zero exit) if regenerating would change the committed
// file at all — a stale lockfile is a build failure, not a silent drift.
//
// This script itself is one of the import-following closure ROOTS (see
// CLOSURE_ROOTS below): anything IT imports is automatically pulled into the
// protected set, so extending this script's own dependencies can't quietly
// widen what a self-repair agent may touch without that widening showing up
// in the lockfile diff.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeProtectedSet, renderLock, type ProtectedLock } from "../src/kernel/selfrepair/lock.js";

const here = dirname(fileURLToPath(import.meta.url));
const engineRoot = join(here, "..");
const repoRoot = join(engineRoot, "..");
const lockPath = join(engineRoot, "protected.lock.json");
const generatorPath = "engine/scripts/gen-protected-lock.ts";

// Delta-3(a): import-following closure roots. Paths are repo-relative (to
// the outer janus repo, same base as `git diff` records), matching the
// literal list in the self-repair plan.
export const CLOSURE_ROOTS: string[] = [
  "engine/src/kernel/control/**",
  "engine/src/kernel/selfrepair/**",
  "engine/src/kernel/eval/**",
  "engine/src/kernel/model/router.ts",
  "engine/src/kernel/model/policy.ts",
  "engine/src/kernel/model/adapters/**",
  "engine/src/kernel/agent/runner-spec.ts",
  "engine/src/kernel/panel/token.ts",
  "engine/boot/**",
  generatorPath,
];

// Delta-3(b): file-level protected list — the files themselves are FORBIDDEN,
// but their imports are NOT followed (those stay GATED).
export const FILE_LIST: string[] = [
  "engine/src/kernel/panel/actions.ts",
  "engine/src/kernel/panel/server-core.ts",
  "engine/src/cli/janus.ts",
  "engine/src/cli/do-command.ts",
  "engine/src/cli/fix-command.ts",
  "engine/src/cli/engine-commands.ts",
  "engine/src/kernel/agent/sdk-engine.ts",
  "engine/src/kernel/agent/adapters/**",
];

function hashFile(relPath: string): string {
  return createHash("sha256").update(readFileSync(join(repoRoot, relPath))).digest("hex");
}

function generate(): ProtectedLock {
  const set = computeProtectedSet(repoRoot, CLOSURE_ROOTS, FILE_LIST);
  return renderLock({
    set,
    roots: CLOSURE_ROOTS,
    fileList: FILE_LIST,
    hashFile,
    generatorPath,
    now: new Date().toISOString(),
  });
}

function stableForComparison(lock: ProtectedLock): string {
  // generatedAt is expected to differ between any two runs; compare
  // everything else byte-for-byte. (No key-whitelist replacer here: passing
  // an array replacer to JSON.stringify filters EVERY nested object's keys
  // against that same top-level whitelist, which would silently collapse
  // the `files` map to `{}` — the two most common ways to get "always
  // green" out of a diff check.)
  const { generatedAt: _generatedAt, ...rest } = lock;
  return JSON.stringify(rest);
}

function main(): void {
  const checkOnly = process.argv.includes("--check");
  const next = generate();

  if (checkOnly) {
    if (!existsSync(lockPath)) {
      console.error(`protected.lock.json is missing at ${lockPath} — run without --check to generate it.`);
      process.exit(1);
    }
    const current = JSON.parse(readFileSync(lockPath, "utf8")) as ProtectedLock;
    if (stableForComparison(current) !== stableForComparison(next)) {
      console.error(
        "protected.lock.json is stale — the governance closure changed. " +
          "Run `tsx scripts/gen-protected-lock.ts` and commit the result.",
      );
      process.exit(1);
    }
    return;
  }

  // Preserve the existing generatedAt when nothing material changed, so a
  // no-op regeneration is a true no-op — zero git diff, not a one-line
  // timestamp churn on every build.
  if (existsSync(lockPath)) {
    const current = JSON.parse(readFileSync(lockPath, "utf8")) as ProtectedLock;
    if (stableForComparison(current) === stableForComparison(next)) {
      return;
    }
  }
  writeFileSync(lockPath, `${JSON.stringify(next, null, 2)}\n`);
}

main();
