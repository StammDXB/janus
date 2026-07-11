// engine/test/control-migrate.test.ts
// S3 Task 11 — `janus migrate-control`: copy -> verify -> backup -> verify ->
// anchor -> verify -> only then remove. Control-plane home (JANUS_CONTROL_HOME)
// is isolated per-test via engine/test/setup.ts. The LEGACY location lives
// under a throwaway tmp dataRoot built fresh per test — never the real data/.
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertControlMigrated, ControlNotMigratedError, migrateControl } from "../src/kernel/control/migrate.js";
import { isPaused } from "../src/kernel/control/killswitch.js";
import { readLedger, verifyLedger } from "../src/kernel/control/ledger.js";
import { resolvePanelToken } from "../src/kernel/panel/token.js";
import { generatePanelToken } from "../src/kernel/panel/server-core.js";
import { ensureControlHome, tokenSecretPath } from "../src/kernel/control/paths.js";

const GENESIS = "0".repeat(64);

interface LegacyEntryBase {
  seq: number;
  ts: string;
  type: string;
  detail: string;
  autonomyLevel?: string;
  verdict?: string;
  payload?: unknown;
  prevHash: string;
}

// Mirrors ledger.ts's private hashEntry canonicalization exactly (same tuple,
// same JSON.stringify order) so the hand-built legacy ledger has a genuinely
// valid pre-HMAC hash chain — matching the pattern already used in
// control-ledger.test.ts's HMAC-forgery fixture.
function hashEntry(e: LegacyEntryBase): string {
  const canonical = JSON.stringify([
    e.seq, e.ts, e.type, e.detail,
    e.autonomyLevel ?? null, e.verdict ?? null, e.payload ?? null, e.prevHash,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

function buildLegacyFixture(dataRoot: string, knownSeed: string): void {
  const controlDir = join(dataRoot, "control");
  mkdirSync(controlDir, { recursive: true });

  const b1: LegacyEntryBase = { seq: 1, ts: "2026-07-10T00:00:00Z", type: "t", detail: "one", prevHash: GENESIS };
  const e1 = { ...b1, hash: hashEntry(b1) };
  const b2: LegacyEntryBase = { seq: 2, ts: "2026-07-10T00:00:01Z", type: "t", detail: "two", prevHash: e1.hash };
  const e2 = { ...b2, hash: hashEntry(b2) };
  const b3: LegacyEntryBase = { seq: 3, ts: "2026-07-10T00:00:02Z", type: "t", detail: "three", prevHash: e2.hash };
  const e3 = { ...b3, hash: hashEntry(b3) };
  writeFileSync(join(controlDir, "ledger.ndjson"), [e1, e2, e3].map((e) => JSON.stringify(e)).join("\n") + "\n");

  writeFileSync(join(controlDir, "panel.secret"), knownSeed + "\n", { mode: 0o600 });

  writeFileSync(
    join(controlDir, "config.json"),
    JSON.stringify({ autoMergeEnabled: false, budget: { dailyCallCap: 300, perJobCallCap: 40, dailyTokenCap: 5_000_000 } }, null, 2) + "\n",
  );

  mkdirSync(join(controlDir, "budget"), { recursive: true });
  writeFileSync(join(controlDir, "budget", "2026-07-10.json"), JSON.stringify({ calls: 1, tokens: 100, costUSD: 0.01 }) + "\n");

  mkdirSync(join(controlDir, "credentials", "business"), { recursive: true });
  writeFileSync(
    join(controlDir, "credentials", "business", "probe.json"),
    JSON.stringify({
      name: "probe", realm: "business", service: "probe-svc", account: "probe-acct",
      scope: "read", autonomyLevel: "OPERATOR", status: "requested", requestedAt: "2026-07-10T00:00:00Z",
    }, null, 2) + "\n",
  );

  writeFileSync(join(controlDir, "PAUSE"), "2026-07-10T00:00:00Z operator pause\n");
}

function freshDataRoot(): string {
  return mkdtempSync(join(tmpdir(), "janus-data-"));
}

function freshBackupRoot(): string {
  return mkdtempSync(join(tmpdir(), "janus-backup-"));
}

describe("janus migrate-control", () => {
  it("happy path: copies, verifies, backs up, retro-anchors the ledger, then removes originals", () => {
    const dataRoot = freshDataRoot();
    const backupRoot = freshBackupRoot();
    const knownSeed = "a".repeat(64);
    buildLegacyFixture(dataRoot, knownSeed);

    const outcome = migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => false, backupRoot });
    expect(outcome.status).toBe("migrated");
    if (outcome.status !== "migrated") throw new Error("unreachable");

    // Killswitch state survived the move.
    expect(isPaused()).toBe(true);

    // Ledger: chain intact, every entry hmac'd, original hash values untouched,
    // plus one new control-migrated entry appended at the tail.
    expect(verifyLedger()).toEqual({ ok: true });
    const entries = readLedger();
    expect(entries).toHaveLength(4);
    expect(entries[0].hash).toBe(hashEntry({ seq: 1, ts: "2026-07-10T00:00:00Z", type: "t", detail: "one", prevHash: GENESIS }));
    expect(entries[1].hash).toBe(hashEntry({ seq: 2, ts: "2026-07-10T00:00:01Z", type: "t", detail: "two", prevHash: entries[0].hash }));
    expect(entries[2].hash).toBe(hashEntry({ seq: 3, ts: "2026-07-10T00:00:02Z", type: "t", detail: "three", prevHash: entries[1].hash }));
    for (const e of entries.slice(0, 3)) expect(e.hmac).toMatch(/^[0-9a-f]{64}$/);
    expect(entries[3].type).toBe("control-migrated");
    expect(entries[3].hmac).toMatch(/^[0-9a-f]{64}$/);

    // Token continuity: same seed -> same token, now resolved from the new home.
    expect(resolvePanelToken()).toBe(generatePanelToken(knownSeed));

    // Originals gone.
    expect(existsSync(join(dataRoot, "control", "panel.secret"))).toBe(false);
    expect(existsSync(join(dataRoot, "control", "ledger.ndjson"))).toBe(false);
    expect(existsSync(join(dataRoot, "control", "PAUSE"))).toBe(false);
    expect(existsSync(join(dataRoot, "control", "budget"))).toBe(false);
    expect(existsSync(join(dataRoot, "control", "credentials"))).toBe(false);

    // Marker + backup, hash-verified.
    expect(existsSync(join(dataRoot, "control", "MIGRATED.json"))).toBe(true);
    expect(existsSync(outcome.backupDir)).toBe(true);
    const backedUpSeed = readFileSync(join(outcome.backupDir, "panel.secret"), "utf8").trim();
    expect(backedUpSeed).toBe(knownSeed);

    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(backupRoot, { recursive: true, force: true });
  });

  it("is idempotent: running again after a successful migration is a no-op", () => {
    const dataRoot = freshDataRoot();
    const backupRoot = freshBackupRoot();
    buildLegacyFixture(dataRoot, "b".repeat(64));
    migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => false, backupRoot });

    const again = migrateControl({ dataRoot, now: "2026-07-11T09:05:00Z", daemonRunning: () => false, backupRoot });
    expect(again).toEqual({ status: "already-migrated" });

    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(backupRoot, { recursive: true, force: true });
  });

  it("fails closed when both locations are populated and divergent — nothing is destroyed", () => {
    const dataRoot = freshDataRoot();
    const backupRoot = freshBackupRoot();
    buildLegacyFixture(dataRoot, "c".repeat(64));

    // Pre-seed the NEW control home with a DIFFERENT panel secret.
    ensureControlHome();
    writeFileSync(tokenSecretPath(), `${"d".repeat(64)}\n`, { mode: 0o600 });

    const outcome = migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => false, backupRoot });
    expect(outcome.status).toBe("refused");

    // Old files fully intact — nothing was copied or removed.
    expect(existsSync(join(dataRoot, "control", "panel.secret"))).toBe(true);
    expect(existsSync(join(dataRoot, "control", "ledger.ndjson"))).toBe(true);

    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(backupRoot, { recursive: true, force: true });
  });

  it("reports a fresh install when no legacy control-plane files exist", () => {
    const dataRoot = freshDataRoot();
    const outcome = migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => false });
    expect(outcome).toEqual({ status: "fresh-install" });
    rmSync(dataRoot, { recursive: true, force: true });
  });

  it("refuses while the panel daemon is running", () => {
    const dataRoot = freshDataRoot();
    buildLegacyFixture(dataRoot, "e".repeat(64));

    const outcome = migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => true });
    expect(outcome.status).toBe("refused");
    expect(existsSync(join(dataRoot, "control", "panel.secret"))).toBe(true);

    rmSync(dataRoot, { recursive: true, force: true });
  });
});

describe("assertControlMigrated (boot guard)", () => {
  it("throws ControlNotMigratedError when legacy control files exist with no migration marker", () => {
    const dataRoot = freshDataRoot();
    buildLegacyFixture(dataRoot, "f".repeat(64));

    expect(() => assertControlMigrated(dataRoot)).toThrow(ControlNotMigratedError);
    expect(() => assertControlMigrated(dataRoot)).toThrow(/janus migrate-control/);

    rmSync(dataRoot, { recursive: true, force: true });
  });

  it("returns (does not throw) once the migration marker is present", () => {
    const dataRoot = freshDataRoot();
    const backupRoot = freshBackupRoot();
    buildLegacyFixture(dataRoot, "g".repeat(64));
    const outcome = migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => false, backupRoot });
    expect(outcome.status).toBe("migrated");

    expect(() => assertControlMigrated(dataRoot)).not.toThrow();

    rmSync(dataRoot, { recursive: true, force: true });
    rmSync(backupRoot, { recursive: true, force: true });
  });

  it("returns (does not throw) on a fresh dataRoot with no legacy control dir at all", () => {
    const dataRoot = freshDataRoot();

    expect(() => assertControlMigrated(dataRoot)).not.toThrow();

    rmSync(dataRoot, { recursive: true, force: true });
  });
});
