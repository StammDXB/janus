// engine/src/kernel/selfrepair/reload.ts
//
// Hot-reload + auto-rollback (§1.3 of the self-repair plan, Task 11). Runs in
// MAIN, post-merge (called right after applyEngineProposal's merge lands):
// build the merged tree into dist.next, probe it on a scratch port BEFORE
// touching the live dist, bank the CURRENT dist as last-good, write a
// probation intent, then swap dist.next -> dist and exit so launchd's
// KeepAlive respawns into the boot shim (engine/boot/shim.mjs), which is the
// other half of this design — see that file. selfConfirmReload is the third
// half: called from `panel serve` startup in the NEW process, it clears the
// intent (probation survived) or ledgers a rollback the shim already
// performed. All three pieces must agree on distManifestHash — see
// dist-manifest.ts.
import { execFileSync, spawn } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { KeychainPort } from "../control/keychain.js";
import { appendLedger, verifyLedger } from "../control/ledger.js";
import { distsDir, lastGoodDistPath, reloadIntentPath, rollbackMarkerPath } from "../control/paths.js";
import { resolvePanelToken } from "../panel/token.js";
import { tscBinPath } from "./sandbox.js";
import { distManifestHash } from "./dist-manifest.js";

const HMAC_SERVICE = "janus-control";
const HMAC_ACCOUNT = "dist-anchor-v1";

function git(cwd: string, args: string[]): void {
  execFileSync("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], { stdio: "pipe" });
}

function distDirOf(repoRoot: string): string {
  return join(repoRoot, "engine", "dist");
}

function distNextDirOf(repoRoot: string): string {
  return join(repoRoot, "engine", "dist.next");
}

export interface BuildResult {
  ok: boolean;
  output: string;
}

export interface ProbeResult {
  ok: boolean;
  output: string;
}

export interface ReloadEngineDeps {
  keychain: KeychainPort;
  runBuild?: (args: { repoRoot: string; outDir: string }) => BuildResult;
  probeCandidate?: (args: { cliPath: string; port: number; dataRoot: string }) => Promise<ProbeResult>;
  exit?: (code: number) => void;
}

export interface ReloadEngineArgs {
  repoRoot: string;
  dataRoot: string;
  mergeSha: string;
  now: string;
  deps: ReloadEngineDeps;
}

export interface ReloadEngineResult {
  ok: boolean;
  reason: string;
  swapped: boolean;
}

function defaultRunBuild(args: { repoRoot: string; outDir: string }): BuildResult {
  try {
    const output = execFileSync(
      process.execPath,
      [tscBinPath(), "-p", join(args.repoRoot, "engine", "tsconfig.json"), "--outDir", args.outDir],
      { stdio: "pipe" },
    ).toString();
    return { ok: true, output };
  } catch (err) {
    const output = err instanceof Error && "stdout" in err ? String((err as { stdout?: unknown }).stdout) : String(err);
    return { ok: false, output };
  }
}

async function pollUntil(check: () => Promise<boolean>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function defaultProbeCandidate(args: { cliPath: string; port: number; dataRoot: string }): Promise<ProbeResult> {
  const child = spawn(
    process.execPath,
    [args.cliPath, "panel", "serve", "--port", String(args.port), "--data", args.dataRoot],
    { stdio: "ignore" },
  );
  try {
    const healthy = await pollUntil(
      () => fetch(`http://127.0.0.1:${args.port}/api/health`).then((r) => r.ok).catch(() => false),
      10_000,
    );
    if (!healthy) return { ok: false, output: "candidate never answered /api/health" };
    const panelToken = resolvePanelToken();
    const page = await fetch(`http://127.0.0.1:${args.port}/?token=${panelToken}`).then((r) => r.text()).catch(() => "");
    const ok = page.includes('id="truth-strip"');
    return { ok, output: ok ? "probe passed" : "truth-strip marker missing from candidate page" };
  } finally {
    child.kill();
  }
}

function hmacKey(kc: KeychainPort): Buffer {
  const hex = kc.getSecret(HMAC_SERVICE, HMAC_ACCOUNT);
  if (hex) return Buffer.from(hex, "hex");
  const key = randomBytes(32);
  kc.setSecret(HMAC_SERVICE, HMAC_ACCOUNT, key.toString("hex"));
  return key;
}

function writeLastGood(hash: string, kc: KeychainPort): void {
  const hmac = createHmac("sha256", hmacKey(kc)).update(hash).digest("hex");
  const path = lastGoodDistPath();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify({ hash, hmac })}\n`);
}

function snapshotDist(repoRoot: string, hash: string): void {
  if (!hash) return;
  const dest = join(distsDir(), hash);
  if (existsSync(dest)) return; // already banked — content-addressed, idempotent
  mkdirSync(dest, { recursive: true, mode: 0o700 });
  cpSync(distDirOf(repoRoot), dest, { recursive: true });
}

export async function reloadEngine(args: ReloadEngineArgs): Promise<ReloadEngineResult> {
  const { repoRoot, dataRoot, mergeSha, now, deps } = args;
  const runBuild = deps.runBuild ?? defaultRunBuild;
  const probeCandidate = deps.probeCandidate ?? defaultProbeCandidate;
  const exit = deps.exit ?? ((code: number) => process.exit(code));

  const nextDir = distNextDirOf(repoRoot);
  rmSync(nextDir, { recursive: true, force: true });

  const build = runBuild({ repoRoot, outDir: nextDir });
  if (!build.ok) {
    git(repoRoot, ["revert", "--no-edit", "-m", "1", mergeSha]);
    appendLedger(
      { type: "engine-reload-build-failed", detail: mergeSha, autonomyLevel: "SYSTEM", payload: { output: build.output } },
      now,
    );
    return { ok: false, reason: "build failed on the merged tree — merge reverted, live dist untouched", swapped: false };
  }

  const probe = await probeCandidate({ cliPath: join(nextDir, "cli", "janus.js"), port: 7778, dataRoot });
  if (!probe.ok) {
    appendLedger(
      { type: "engine-reload-probe-failed", detail: mergeSha, autonomyLevel: "SYSTEM", payload: { output: probe.output } },
      now,
    );
    return { ok: false, reason: `pre-swap probe failed — live dist untouched: ${probe.output}`, swapped: false };
  }

  const prevDistHash = distManifestHash(distDirOf(repoRoot));
  const nextDistHash = distManifestHash(nextDir);

  snapshotDist(repoRoot, prevDistHash);
  writeLastGood(prevDistHash, deps.keychain);

  const intentPath = reloadIntentPath();
  mkdirSync(dirname(intentPath), { recursive: true, mode: 0o700 });
  writeFileSync(intentPath, `${JSON.stringify({ mergeSha, prevDistHash, nextDistHash, attempt: 0 }, null, 2)}\n`);

  rmSync(distDirOf(repoRoot), { recursive: true, force: true });
  renameSync(nextDir, distDirOf(repoRoot));

  appendLedger(
    { type: "engine-reload-swapped", detail: mergeSha, autonomyLevel: "SYSTEM", payload: { prevDistHash, nextDistHash } },
    now,
  );

  exit(0);
  return { ok: true, reason: "swapped — process exiting for launchd respawn under probation", swapped: true };
}

export interface SelfConfirmResult {
  action: "cleared" | "rolled-back" | "none";
}

// Called once from `panel serve` startup in the NEW process (cli/janus.ts).
// Never throws — a broken read here must not crash the panel it's supposed
// to be confirming.
export function selfConfirmReload(args: { repoRoot: string; keychain: KeychainPort; now: string }): SelfConfirmResult {
  const intentPath = reloadIntentPath();
  if (existsSync(intentPath)) {
    let intent: { mergeSha: string; nextDistHash: string } | null = null;
    try {
      intent = JSON.parse(readFileSync(intentPath, "utf8"));
    } catch {
      return { action: "none" };
    }
    const ledgerOk = verifyLedger().ok;
    const manifestOk = intent && distManifestHash(distDirOf(args.repoRoot)) === intent.nextDistHash;
    if (ledgerOk && manifestOk && intent) {
      rmSync(intentPath, { force: true });
      writeLastGood(intent.nextDistHash, args.keychain);
      appendLedger({ type: "engine-reloaded", detail: intent.mergeSha, autonomyLevel: "SYSTEM" }, args.now);
      return { action: "cleared" };
    }
    return { action: "none" };
  }

  const markerPath = rollbackMarkerPath();
  if (existsSync(markerPath)) {
    let marker: { from: string; to: string } | null = null;
    try {
      marker = JSON.parse(readFileSync(markerPath, "utf8"));
    } catch {
      marker = null;
    }
    rmSync(markerPath, { force: true });
    appendLedger(
      { type: "engine-rolled-back", detail: `restored last-good dist (${marker?.to ?? "unknown"})`, autonomyLevel: "SYSTEM", payload: marker ?? {} },
      args.now,
    );
    return { action: "rolled-back" };
  }

  return { action: "none" };
}
