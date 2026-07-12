// engine/test/boot-shim.test.ts
//
// Spawns the REAL committed engine/boot/shim.mjs (byte-copied into a fake
// repo layout so its self-relative dist resolution — join(__dirname, "..",
// "dist") — finds a fake, test-controlled dist instead of the real one).
// JANUS_CONTROL_HOME points at a tmp vault (global setup.ts already isolates
// this per test). §1.3 of the self-repair plan, Task 11.
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { distManifestHash } from "../src/kernel/selfrepair/dist-manifest.js";

const REAL_SHIM = join(process.cwd(), "boot", "shim.mjs");

function makeFakeRepo(): { repo: string; markerPath: string } {
  const repo = mkdtempSync(join(tmpdir(), "janus-shim-repo-"));
  mkdirSync(join(repo, "engine", "boot"), { recursive: true });
  copyFileSync(REAL_SHIM, join(repo, "engine", "boot", "shim.mjs"));
  const markerPath = join(mkdtempSync(join(tmpdir(), "janus-shim-marker-")), "marker.json");
  return { repo, markerPath };
}

// Writes a fake dist/cli/janus.js that, on import, records its own variant
// tag + the forwarded argv into the marker file, then exits cleanly.
function writeFakeDist(distDir: string, variant: string): void {
  mkdirSync(join(distDir, "cli"), { recursive: true });
  writeFileSync(
    join(distDir, "cli", "janus.js"),
    [
      "import { writeFileSync } from 'node:fs';",
      `const marker = process.env.SHIM_TEST_MARKER;`,
      `writeFileSync(marker, JSON.stringify({ variant: ${JSON.stringify(variant)}, argv: process.argv.slice(2) }));`,
    ].join("\n"),
  );
}

function runShim(repo: string, markerPath: string, args: string[] = ["panel", "serve"]): void {
  execFileSync(process.execPath, [join(repo, "engine", "boot", "shim.mjs"), ...args], {
    env: { ...process.env, SHIM_TEST_MARKER: markerPath },
    stdio: "pipe",
  });
}

function readMarker(markerPath: string): { variant: string; argv: string[] } {
  return JSON.parse(readFileSync(markerPath, "utf8"));
}

describe("engine/boot/shim.mjs", () => {
  it("(a) no intent: boots the current dist, argv forwarded", () => {
    const { repo, markerPath } = makeFakeRepo();
    writeFakeDist(join(repo, "engine", "dist"), "new");
    runShim(repo, markerPath, ["panel", "serve", "--port", "7777"]);
    expect(readMarker(markerPath)).toEqual({ variant: "new", argv: ["panel", "serve", "--port", "7777"] });
  });

  it("(b) intent attempt:0 -> rewritten to attempt:1 BEFORE boot, current dist still boots", () => {
    const { repo, markerPath } = makeFakeRepo();
    writeFakeDist(join(repo, "engine", "dist"), "new");
    const controlHome = process.env.JANUS_CONTROL_HOME!;
    writeFileSync(
      join(controlHome, "reload.intent.json"),
      JSON.stringify({ mergeSha: "abc", prevDistHash: "oldhash", nextDistHash: "newhash", attempt: 0 }),
    );
    runShim(repo, markerPath);
    expect(readMarker(markerPath).variant).toBe("new");
    const intent = JSON.parse(readFileSync(join(controlHome, "reload.intent.json"), "utf8"));
    expect(intent.attempt).toBe(1);
    expect(intent.mergeSha).toBe("abc"); // rest of the intent survives the bump
  });

  it("(c) intent attempt:1 + last-good snapshot present -> dist bytes restored, intent deleted, rollback marker written, THEN boots the restored (old) dist", () => {
    const { repo, markerPath } = makeFakeRepo();
    const distDir = join(repo, "engine", "dist");
    writeFakeDist(distDir, "new"); // the broken candidate currently on disk
    const controlHome = process.env.JANUS_CONTROL_HOME!;

    // Bank a last-good snapshot of the OLD dist under dists/<oldhash>/.
    const oldSnapshotDir = mkdtempSync(join(tmpdir(), "janus-shim-oldsnap-"));
    writeFakeDist(oldSnapshotDir, "old");
    const oldHash = distManifestHash(oldSnapshotDir);
    mkdirSync(join(controlHome, "dists", oldHash), { recursive: true });
    cpSync(oldSnapshotDir, join(controlHome, "dists", oldHash), { recursive: true });

    writeFileSync(
      join(controlHome, "reload.intent.json"),
      JSON.stringify({ mergeSha: "abc", prevDistHash: oldHash, nextDistHash: "newhash", attempt: 1 }),
    );

    runShim(repo, markerPath);

    expect(readMarker(markerPath).variant).toBe("old"); // booted the RESTORED dist, not the broken one
    expect(existsSync(join(controlHome, "reload.intent.json"))).toBe(false);
    const rollback = JSON.parse(readFileSync(join(controlHome, "rollback.marker.json"), "utf8"));
    expect(rollback.to).toBe(oldHash);
    expect(distManifestHash(distDir)).toBe(oldHash); // dist bytes now match the restored snapshot
  });

  it("(d) shim-internal error (corrupt intent JSON) -> still boots, fail toward liveness", () => {
    const { repo, markerPath } = makeFakeRepo();
    writeFakeDist(join(repo, "engine", "dist"), "new");
    const controlHome = process.env.JANUS_CONTROL_HOME!;
    writeFileSync(join(controlHome, "reload.intent.json"), "{ not valid json !!");
    runShim(repo, markerPath);
    expect(readMarker(markerPath).variant).toBe("new");
  });

  it("(e) idempotency: running the (c) restore scenario twice is safe", () => {
    const { repo, markerPath } = makeFakeRepo();
    const distDir = join(repo, "engine", "dist");
    writeFakeDist(distDir, "new");
    const controlHome = process.env.JANUS_CONTROL_HOME!;

    const oldSnapshotDir = mkdtempSync(join(tmpdir(), "janus-shim-oldsnap-"));
    writeFakeDist(oldSnapshotDir, "old");
    const oldHash = distManifestHash(oldSnapshotDir);
    mkdirSync(join(controlHome, "dists", oldHash), { recursive: true });
    cpSync(oldSnapshotDir, join(controlHome, "dists", oldHash), { recursive: true });
    writeFileSync(
      join(controlHome, "reload.intent.json"),
      JSON.stringify({ mergeSha: "abc", prevDistHash: oldHash, nextDistHash: "newhash", attempt: 1 }),
    );

    runShim(repo, markerPath); // first run: restores
    expect(readMarker(markerPath).variant).toBe("old");

    // Steady state after restore: last-good.json now agrees with the restored dist.
    writeFileSync(join(controlHome, "last-good.json"), JSON.stringify({ hash: oldHash, hmac: "unused-by-shim" }));

    runShim(repo, markerPath); // second run: no intent, manifest already matches last-good -> no-op restore, still boots fine
    expect(readMarker(markerPath).variant).toBe("old");
  });
});
