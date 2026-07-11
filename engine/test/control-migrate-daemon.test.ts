// engine/test/control-migrate-daemon.test.ts
// S3 Task 14 (IMP-2) — post-migration daemon integration proof.
// After `janus migrate-control` relocates the control plane, the panel token
// resolved from the NEW control home must be byte-identical to the one derived
// from the legacy panel.secret (same-token-survives-migration), and a REAL
// loopback panel server booted with that token must accept the correct token
// (200) and reject a wrong one (403). Control-plane home (JANUS_CONTROL_HOME)
// and the ledger keychain are isolated per-test via engine/test/setup.ts.
import { describe, it, expect, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { migrateControl } from "../src/kernel/control/migrate.js";
import { resolvePanelToken } from "../src/kernel/panel/token.js";
import { generatePanelToken } from "../src/kernel/panel/server-core.js";
import { startPanelServer, type PanelServerHandle } from "../src/kernel/panel/server.js";

const GENESIS = "0".repeat(64);

// Mirrors ledger.ts's private hashEntry canonicalization exactly so the
// hand-built legacy ledger carries a genuinely valid pre-HMAC hash chain
// (matching control-migrate.test.ts's fixture).
function hashEntry(e: { seq: number; ts: string; type: string; detail: string; prevHash: string }): string {
  const canonical = JSON.stringify([e.seq, e.ts, e.type, e.detail, null, null, null, e.prevHash]);
  return createHash("sha256").update(canonical).digest("hex");
}

// A legacy control plane holding a KNOWN panel seed, a valid single-entry
// ledger, and an engaged killswitch — but deliberately NO config.json (init,
// run first per the real runbook, already seeds config in the control home; a
// divergent legacy copy would be the MIN-2 footgun, out of scope here).
function seedLegacyControlPlane(dataRoot: string, knownSeed: string): void {
  const controlDir = join(dataRoot, "control");
  mkdirSync(controlDir, { recursive: true });

  const base = { seq: 1, ts: "2026-07-10T00:00:00Z", type: "t", detail: "one", prevHash: GENESIS };
  const entry = { ...base, hash: hashEntry(base) };
  writeFileSync(join(controlDir, "ledger.ndjson"), JSON.stringify(entry) + "\n");

  writeFileSync(join(controlDir, "panel.secret"), knownSeed + "\n", { mode: 0o600 });
  writeFileSync(join(controlDir, "PAUSE"), "2026-07-10T00:00:00Z operator pause\n");
}

async function fetchJson(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url);
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

describe("post-migration daemon integration (IMP-2)", () => {
  const handles: PanelServerHandle[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const h of handles) { try { await h.close(); } catch { /* ignore */ } }
    handles.length = 0;
    for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
    dirs.length = 0;
  });

  it("same panel token survives migration and gates a real loopback server (200 correct / 403 wrong)", async () => {
    const dataRoot = mkdtempSync(join(tmpdir(), "janus-migrate-daemon-data-"));
    const backupRoot = mkdtempSync(join(tmpdir(), "janus-migrate-daemon-backup-"));
    dirs.push(dataRoot, backupRoot);
    const knownSeed = "a".repeat(64);

    // Runbook order: init (scaffolds the dataRoot the panel reads + control-home
    // config), THEN the operator migrates the legacy control plane in place.
    initData(dataRoot);
    seedLegacyControlPlane(dataRoot, knownSeed);

    const outcome = migrateControl({ dataRoot, now: "2026-07-11T09:00:00Z", daemonRunning: () => false, backupRoot });
    expect(outcome.status).toBe("migrated");

    // Token continuity: the token resolved from the NEW control home equals the
    // one the legacy seed would have derived — the daemon keeps the same URL.
    const resolved = resolvePanelToken();
    expect(resolved).toBe(generatePanelToken(knownSeed));

    // Boot the REAL panel server on an ephemeral port with the resolved token.
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token: resolved,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-07-11T10:00:00Z",
    });
    handles.push(handle);

    const base = `http://127.0.0.1:${handle.port}`;

    const good = await fetchJson(`${base}/api/state?token=${resolved}`);
    expect(good.status).toBe(200);
    expect(good.body).toHaveProperty("killswitch");

    const bad = await fetchJson(`${base}/api/state?token=WRONG-TOKEN`);
    expect(bad.status).toBe(403);
    expect((bad.body as Record<string, unknown>).error).toBe("forbidden");
  }, 60_000);
});
