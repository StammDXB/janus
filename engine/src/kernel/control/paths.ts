import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

function expandTilde(p: string): string {
  if (p === "~") return homedir();
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

/** Control home: JANUS_CONTROL_HOME (tests/isolation) or ~/.janus/control.
 *  Computed on EVERY call (no caching) so tests can repoint it per-test. */
export function controlHome(): string {
  const env = process.env.JANUS_CONTROL_HOME;
  return env && env.trim() ? resolve(expandTilde(env.trim())) : join(homedir(), ".janus", "control");
}

export function killswitchPath(): string {
  return join(controlHome(), "PAUSE");
}

export function ledgerPath(): string {
  return join(controlHome(), "ledger.ndjson");
}

export function budgetDir(): string {
  return join(controlHome(), "budget");
}

export function configPath(): string {
  return join(controlHome(), "config.json");
}

// S7 governed web-fetch (kernel/web/fetch.ts): deny-by-default host allowlist.
// Lives in the control plane (like config.json/budget/) — never under a
// caller-supplied dataRoot, so no test/tmp dir can silently diverge from the
// one chokepoint that actually gates egress.
export function webAllowlistPath(): string {
  return join(controlHome(), "web-allowlist.json");
}

// Self-repair integration-branch config (§1.4 preflight check 4). Seeded once,
// never inferred — loadEngineConfig() (selfrepair/preflight.ts) fails closed
// if this file is absent.
export function engineConfigPath(): string {
  return join(controlHome(), "engine.json");
}

export function tokenSecretPath(): string {
  return join(controlHome(), "panel.secret");
}

export function tokenUrlPath(): string {
  return join(controlHome(), "panel.url");
}

export function credentialsDir(): string {
  return join(controlHome(), "credentials");
}

// Self-repair engine-proposal vault store (Task 8). HMAC-stamped cards live
// here, one file per proposal id — never in the skill proposals store
// (control/proposal.ts), which is untouched by this wave.
export function engineProposalsDir(): string {
  return join(controlHome(), "engine-proposals");
}

// Hardening: daemon entrypoint + logs must not be agent-writable either.
export function panelLauncherPath(): string {
  return join(controlHome(), "panel.launcher.sh");
}

export function daemonLogBase(): string {
  return join(controlHome(), "panel.daemon");
}

// Self-repair hot-reload + auto-rollback (§1.3, Task 11). The boot shim
// (engine/boot/shim.mjs) reads reload.intent.json / last-good.json /
// dists/<hash>/ directly off disk with its own inlined copy of this logic —
// it is dependency-free by design and cannot import compiled TS — so these
// paths are the single source of truth both sides must agree on.
export function reloadIntentPath(): string {
  return join(controlHome(), "reload.intent.json");
}

export function lastGoodDistPath(): string {
  return join(controlHome(), "last-good.json");
}

export function distsDir(): string {
  return join(controlHome(), "dists");
}

export function rollbackMarkerPath(): string {
  return join(controlHome(), "rollback.marker.json");
}

export function candidatePidPath(): string {
  return join(controlHome(), "candidate.pid.json");
}

// Migration support
export function backupsRoot(): string {
  return join(homedir(), ".janus", "backups");
}

export function legacyControlDir(dataRoot: string): string {
  return join(dataRoot, "control");
}

/** mkdir -p controlHome (+budget, +credentials) with mode 0700. Idempotent. */
export function ensureControlHome(): string {
  const home = controlHome();
  mkdirSync(home, { recursive: true, mode: 0o700 });
  mkdirSync(budgetDir(), { recursive: true, mode: 0o700 });
  mkdirSync(credentialsDir(), { recursive: true, mode: 0o700 });
  return home;
}
