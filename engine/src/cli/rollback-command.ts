// engine/src/cli/rollback-command.ts
//
// `janus rollback` — the manual escape hatch for §1.3's hot-reload design.
// Dist-only restore of last-good: never touches git, never touches the
// ledger's merge history (a red card + `git revert` is the proper fix for
// the underlying change; this just gets the daemon booting again NOW).
// Mirrors the boot shim's own restore logic (engine/boot/shim.mjs) but runs
// as an explicit operator command rather than an automatic boot-time check.
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { distsDir, lastGoodDistPath } from "../kernel/control/paths.js";

export interface RollbackResult {
  ok: boolean;
  reason: string;
  hash?: string;
}

export function rollbackToLastGood(repoRoot: string): RollbackResult {
  const lastGoodPath = lastGoodDistPath();
  if (!existsSync(lastGoodPath)) {
    return { ok: false, reason: "no last-good.json recorded yet — nothing to roll back to" };
  }

  let hash: string | undefined;
  try {
    hash = (JSON.parse(readFileSync(lastGoodPath, "utf8")) as { hash?: string }).hash;
  } catch {
    return { ok: false, reason: "last-good.json is unreadable" };
  }
  if (!hash) return { ok: false, reason: "last-good.json has no hash recorded" };

  const snapshot = join(distsDir(), hash);
  if (!existsSync(snapshot)) return { ok: false, reason: `snapshot for ${hash} not found under dists/` };

  const distDir = join(repoRoot, "engine", "dist");
  rmSync(distDir, { recursive: true, force: true });
  cpSync(snapshot, distDir, { recursive: true });
  return { ok: true, reason: `restored last-good dist (${hash})`, hash };
}
