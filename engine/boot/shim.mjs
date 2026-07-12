// engine/boot/shim.mjs — Tier 0, dependency-free ESM boot shim (§1.3). The
// panel launcher execs THIS instead of dist/cli/janus.js directly. Intent
// attempt 0->1 = optimistic first boot under probation; attempt >= 1 = the
// prior boot never reached self-confirm, restore last-good bytes + mark
// rollback; no intent but manifest != last-good.hash = out-of-band byte
// corruption (Drill B), same restore. No worktree import()s, no ledger
// writes (no HMAC key here), dependency-free. Any internal error here still
// falls through to booting whatever dist is on disk — fail toward liveness.
import { existsSync, readFileSync, writeFileSync, readdirSync, cpSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = join(HERE, "..", "dist");

function controlHome() {
  const env = process.env.JANUS_CONTROL_HOME;
  return env && env.trim() ? resolve(env.trim()) : join(homedir(), ".janus", "control");
}

function readJsonSafe(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

// Mirrors kernel/selfrepair/dist-manifest.ts's distManifestHash byte-for-byte.
function manifestHash(dir) {
  if (!existsSync(dir)) return "";
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, e.name);
      if (e.isDirectory()) walk(abs); else if (e.isFile()) files.push(abs);
    }
  };
  walk(dir);
  files.sort();
  const hash = createHash("sha256");
  for (const abs of files) {
    hash.update(relative(dir, abs).replace(/\\/g, "/")).update("\0").update(readFileSync(abs)).update("\0");
  }
  return hash.digest("hex");
}

function restoreLastGood(home, hash) {
  const snapshot = join(home, "dists", hash);
  if (!hash || !existsSync(snapshot)) return false;
  rmSync(DIST_DIR, { recursive: true, force: true });
  cpSync(snapshot, DIST_DIR, { recursive: true });
  return true;
}

function markRolledBack(home, from, to) {
  const body = { from, to, ts: new Date().toISOString() };
  writeFileSync(join(home, "rollback.marker.json"), `${JSON.stringify(body)}\n`);
}

function runPreBootChecks() {
  const home = controlHome();
  const intentPath = join(home, "reload.intent.json");
  const intent = existsSync(intentPath) ? readJsonSafe(intentPath) : null;
  if (intent) {
    if ((intent.attempt ?? 0) < 1) {
      writeFileSync(intentPath, `${JSON.stringify({ ...intent, attempt: 1 }, null, 2)}\n`);
    } else if (restoreLastGood(home, intent.prevDistHash)) {
      rmSync(intentPath, { force: true });
      markRolledBack(home, intent.nextDistHash, intent.prevDistHash);
    }
    return;
  }
  const lastGood = readJsonSafe(join(home, "last-good.json"));
  if (lastGood && lastGood.hash && manifestHash(DIST_DIR) !== lastGood.hash) {
    if (restoreLastGood(home, lastGood.hash)) markRolledBack(home, "corrupt", lastGood.hash);
  }
}

// Fail toward liveness: a broken control-plane read/write must never block
// booting whatever dist already exists on disk.
try { runPreBootChecks(); } catch { /* see comment above */ }
await import(join(DIST_DIR, "cli", "janus.js"));
