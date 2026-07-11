// engine/src/kernel/control/migrate.ts
// S3 Task 11 — `janus migrate-control`: relocate the control plane from the
// legacy, agent-writable `<dataRoot>/control` into the control home
// (control/paths.ts — ~/.janus/control by default, JANUS_CONTROL_HOME in
// tests). Explicit operator command, NOT boot-time auto-migration: the live
// daemon could be appending to the ledger mid-copy, so an automatic migration
// racing a KeepAlive daemon could interleave writes between copy and verify.
//
// Algorithm: copy -> verify -> backup -> verify -> anchor -> verify -> only
// THEN remove. Any failure before the final removal step leaves the legacy
// files fully intact (reversible by construction — the new, half-built
// directory can simply be deleted).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  backupsRoot, budgetDir, configPath, controlHome, credentialsDir,
  ensureControlHome, killswitchPath, ledgerPath, legacyControlDir,
  panelLauncherPath, tokenSecretPath, tokenUrlPath,
} from "./paths.js";
import { appendLedger, readLedger, retroAnchorLedger, verifyChain, verifyLedger, type LedgerEntry } from "./ledger.js";
// Pure, side-effect-free (sha256(seed).slice(0,32)) — imported rather than
// re-derived so the token-continuity check can never drift from the one true
// token formula the panel itself uses.
import { generatePanelToken } from "../panel/server-core.js";

// panel.daemon.*.log deliberately NOT migrated — disposable, `panel install`
// repoints them at fire time.
export const CONTROL_PLANE_ITEMS = [
  "PAUSE", "ledger.ndjson", "config.json", "panel.secret", "panel.url",
  "panel.launcher.sh", "budget", "credentials",
] as const;

type ControlPlaneItem = (typeof CONTROL_PLANE_ITEMS)[number];

export interface MigrateArgs {
  dataRoot: string;
  now: string;
  daemonRunning?: () => boolean; // default: `launchctl list com.janus.panel` exit-0 probe
  backupRoot?: string; // default: paths.backupsRoot()
}

export type MigrateOutcome =
  | { status: "migrated"; files: string[]; backupDir: string }
  | { status: "already-migrated" }
  | { status: "fresh-install" }
  | { status: "refused"; reason: string };

function destFor(item: ControlPlaneItem): string {
  switch (item) {
    case "PAUSE": return killswitchPath();
    case "ledger.ndjson": return ledgerPath();
    case "config.json": return configPath();
    case "panel.secret": return tokenSecretPath();
    case "panel.url": return tokenUrlPath();
    case "panel.launcher.sh": return panelLauncherPath();
    case "budget": return budgetDir();
    case "credentials": return credentialsDir();
  }
}

function defaultDaemonRunning(): boolean {
  try {
    execFileSync("launchctl", ["list", "com.janus.panel"], { stdio: "pipe" });
    return true;
  } catch {
    return false; // not loaded (or launchctl unavailable) — treat as not running
  }
}

function sha256File(p: string): string {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

// sha256 per relative file path, walking directories recursively. A plain
// file hashes to { "": <sha256> }. A missing path hashes to {} (empty tree),
// so "both absent" and "both present and identical" are each single,
// unambiguous comparisons via treesMatch.
function hashTree(root: string): Record<string, string> {
  if (!existsSync(root)) return {};
  if (!statSync(root).isDirectory()) return { "": sha256File(root) };
  const out: Record<string, string> = {};
  const walk = (dir: string, prefix: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = prefix ? join(prefix, entry.name) : entry.name;
      if (entry.isDirectory()) walk(abs, rel);
      else out[rel] = sha256File(abs);
    }
  };
  walk(root, "");
  return out;
}

function treesMatch(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a).sort();
  const bk = Object.keys(b).sort();
  if (ak.length !== bk.length) return false;
  return ak.every((k, i) => k === bk[i] && a[k] === b[k]);
}

function readLedgerFile(path: string): LedgerEntry[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LedgerEntry);
}

// Anything present in BOTH locations must match byte-for-byte (a crashed
// prior run resuming) — a divergent overlap refuses rather than guessing
// which side is authoritative. Nothing is copied or removed yet.
function findDivergentItem(present: readonly ControlPlaneItem[], legacyDir: string): ControlPlaneItem | null {
  for (const item of present) {
    const dest = destFor(item);
    if (existsSync(dest) && !treesMatch(hashTree(join(legacyDir, item)), hashTree(dest))) {
      return item;
    }
  }
  return null;
}

function copyItems(present: readonly ControlPlaneItem[], legacyDir: string): void {
  for (const item of present) {
    cpSync(join(legacyDir, item), destFor(item), { recursive: true });
  }
}

// Post-copy verification: byte-identical copy per item, the ledger's hash
// chain (pre-HMAC — anchoring happens later) intact on both sides, and (for
// the panel secret) the same seed deriving the same token. Throws on any
// mismatch — the caller has not removed any legacy file yet, so a throw here
// is safely recoverable by deleting the half-built new directory.
function verifyCopy(present: readonly ControlPlaneItem[], legacyDir: string): void {
  for (const item of present) {
    if (!treesMatch(hashTree(join(legacyDir, item)), hashTree(destFor(item)))) {
      throw new Error(`migrate-control: post-copy verification failed for "${item}"`);
    }
  }
  if (present.includes("ledger.ndjson")) {
    const legacyChain = verifyChain(readLedgerFile(join(legacyDir, "ledger.ndjson")));
    const newChain = verifyChain(readLedger());
    if (!legacyChain.ok || !newChain.ok) {
      throw new Error("migrate-control: ledger chain verification failed post-copy");
    }
  }
  if (present.includes("panel.secret")) {
    const oldSeed = readFileSync(join(legacyDir, "panel.secret"), "utf8").trim();
    const newSeed = readFileSync(tokenSecretPath(), "utf8").trim();
    if (generatePanelToken(oldSeed) !== generatePanelToken(newSeed)) {
      throw new Error("migrate-control: panel token continuity check failed post-copy");
    }
  }
}

// Backup lives outside the repo — agent-writable data/ must never hold a
// backup containing panel.secret + the ledger, or it recreates the
// vulnerability this whole wave closes. sha256-verified per item.
function backupItems(present: readonly ControlPlaneItem[], backupRoot: string, now: string): string {
  const backupDir = join(backupRoot, `control-migration-${now.replace(/:/g, "-")}`);
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  for (const item of present) {
    cpSync(destFor(item), join(backupDir, item), { recursive: true });
    if (!treesMatch(hashTree(destFor(item)), hashTree(join(backupDir, item)))) {
      throw new Error(`migrate-control: backup verification failed for "${item}"`);
    }
  }
  return backupDir;
}

// Retro-anchor the new ledger with HMAC (creates the Keychain key if this
// install has never appended before) and verify it fully, including HMAC.
function anchorLedgerIfPresent(present: readonly ControlPlaneItem[]): void {
  if (!present.includes("ledger.ndjson")) return;
  retroAnchorLedger();
  const v = verifyLedger();
  if (!v.ok) throw new Error(`migrate-control: post-anchor ledger verification failed (${v.reason ?? `brokenAt ${v.brokenAt}`})`);
}

// Only called once every prior step has verified clean: removes the migrated
// originals, writes the marker, and ledgers the move (in the NEW ledger).
function finalizeMigration(present: readonly ControlPlaneItem[], legacyDir: string, backupDir: string, now: string): MigrateOutcome {
  for (const item of present) {
    rmSync(join(legacyDir, item), { recursive: true, force: true });
  }
  const files = [...present] as string[];
  const markerPath = join(legacyDir, "MIGRATED.json");
  writeFileSync(markerPath, JSON.stringify({ at: now, movedTo: controlHome(), backupDir, files }, null, 2) + "\n");
  appendLedger(
    { type: "control-migrated", detail: `${legacyDir} -> ${controlHome()}`, autonomyLevel: "OPERATOR", payload: { files, backupDir } },
    now,
  );
  return { status: "migrated", files, backupDir };
}

// Boot guard: between a code deploy and running `migrate-control`, the
// legacy `<dataRoot>/control` files (PAUSE included) still hold the live
// state while every fn in paths.ts now reads the (empty) new control home.
// Left unchecked, an upgrade would silently un-pause the killswitch. Any CLI
// action other than `migrate-control` itself must refuse to run until the
// migration marker exists.
export class ControlNotMigratedError extends Error {
  constructor(legacyDir: string) {
    super(`legacy control-plane files present at "${legacyDir}" — run "janus migrate-control" before continuing`);
    this.name = "ControlNotMigratedError";
  }
}

// `janus init` still scaffolds a handful of empty directories under
// `<dataRoot>/control` (e.g. `credentials/business`, `credentials/personal` —
// vestigial from before credentials moved into the control home). An empty
// scaffold dir is not legacy DATA that needs migrating, so presence here
// means "contains at least one file", not merely "the path exists" —
// otherwise every fresh `janus init` would permanently trip the guard.
function hasLegacyContent(path: string): boolean {
  if (!existsSync(path)) return false;
  if (!statSync(path).isDirectory()) return true;
  return readdirSync(path, { withFileTypes: true }).some((entry) =>
    entry.isDirectory() ? hasLegacyContent(join(path, entry.name)) : true,
  );
}

export function assertControlMigrated(dataRoot: string): void {
  const legacyDir = legacyControlDir(dataRoot);
  if (existsSync(join(legacyDir, "MIGRATED.json"))) return;
  const hasLegacyItem = CONTROL_PLANE_ITEMS.some((item) => hasLegacyContent(join(legacyDir, item)));
  if (hasLegacyItem) throw new ControlNotMigratedError(legacyDir);
}

export function migrateControl(args: MigrateArgs): MigrateOutcome {
  const daemonRunning = args.daemonRunning ?? defaultDaemonRunning;
  if (daemonRunning()) {
    return { status: "refused", reason: "panel daemon is running — launchctl unload it first" };
  }

  const legacyDir = legacyControlDir(args.dataRoot);
  if (existsSync(join(legacyDir, "MIGRATED.json"))) {
    return { status: "already-migrated" };
  }

  const present = CONTROL_PLANE_ITEMS.filter((item) => existsSync(join(legacyDir, item)));
  if (present.length === 0) {
    ensureControlHome();
    return { status: "fresh-install" };
  }

  const divergent = findDivergentItem(present, legacyDir);
  if (divergent) {
    return { status: "refused", reason: `both locations populated and divergent for "${divergent}" — resolve manually` };
  }

  ensureControlHome();
  copyItems(present, legacyDir);
  verifyCopy(present, legacyDir);

  const backupDir = backupItems(present, args.backupRoot ?? backupsRoot(), args.now);
  anchorLedgerIfPresent(present);

  return finalizeMigration(present, legacyDir, backupDir, args.now);
}
