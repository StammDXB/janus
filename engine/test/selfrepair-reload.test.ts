// engine/test/selfrepair-reload.test.ts
//
// Hot-reload + auto-rollback (§1.3 of the self-repair plan, Task 11). Uses a
// throwaway git fixture repo (never the real janus repo) and injected
// build/probe/exit seams — no real tsc compile, no real network probe. Real
// darwin sandboxed verification already lives in selfrepair-verify.
// JANUS_CONTROL_HOME is auto-set per test by test/setup.ts.
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendLedger, readLedger } from "../src/kernel/control/ledger.js";
import { InMemoryKeychain } from "../src/kernel/control/keychain.js";
import { distsDir, lastGoodDistPath, reloadIntentPath } from "../src/kernel/control/paths.js";
import { distManifestHash } from "../src/kernel/selfrepair/dist-manifest.js";
import { reloadEngine, selfConfirmReload, type ReloadEngineDeps } from "../src/kernel/selfrepair/reload.js";

const cleanupDirs: string[] = [];
afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(repo: string, args: string[]): string {
  return execFileSync("git", ["-C", repo, "-c", "core.hooksPath=/dev/null", ...args], { stdio: "pipe" }).toString();
}

function writeDist(dir: string, content: string): void {
  mkdirSync(join(dir, "cli"), { recursive: true });
  writeFileSync(join(dir, "cli", "janus.js"), content);
}

// Seeds a git repo with a REAL merge commit (mergeSha), mirroring
// applyEngineProposal's mergeBranch --no-ff — `git revert -m 1` requires an
// actual merge commit (parent 1 = mainline) to mean anything; a plain commit
// errors on -m.
function seedRepo(): { repo: string; mergeSha: string } {
  const repo = mkdtempSync(join(tmpdir(), "janus-reload-repo-"));
  cleanupDirs.push(repo);
  writeDist(join(repo, "engine", "dist"), "console.log('old');\n");
  git(repo, ["init", "-q", "-b", "master"]);
  git(repo, ["config", "user.email", "t@t.t"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "init"]);
  git(repo, ["checkout", "-q", "-b", "candidate"]);
  writeFileSync(join(repo, "engine", "candidate-marker.txt"), "candidate change\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "candidate change"]);
  git(repo, ["checkout", "-q", "master"]);
  git(repo, ["merge", "--no-ff", "-m", "merge candidate", "candidate"]);
  const mergeSha = git(repo, ["rev-parse", "HEAD"]).trim();
  return { repo, mergeSha };
}

function baseDeps(overrides: Partial<ReloadEngineDeps> = {}): ReloadEngineDeps {
  return {
    keychain: new InMemoryKeychain(),
    exit: () => {}, // never the real process.exit in tests
    ...overrides,
  };
}

describe("distManifestHash", () => {
  it("is order-stable: same files, different insertion/readdir order -> same hash", () => {
    const a = mkdtempSync(join(tmpdir(), "janus-manifest-a-"));
    const b = mkdtempSync(join(tmpdir(), "janus-manifest-b-"));
    cleanupDirs.push(a, b);
    writeDist(a, "one");
    writeFileSync(join(a, "extra.txt"), "two");
    // Same content, written in the opposite order.
    writeFileSync(join(b, "extra.txt"), "two");
    writeDist(b, "one");
    expect(distManifestHash(a)).toBe(distManifestHash(b));
  });

  it("is content-sensitive: one changed byte changes the hash", () => {
    const a = mkdtempSync(join(tmpdir(), "janus-manifest-c-"));
    cleanupDirs.push(a);
    writeDist(a, "same");
    const before = distManifestHash(a);
    writeDist(a, "SAME"); // same length, different bytes
    expect(distManifestHash(a)).not.toBe(before);
  });

  it("returns empty string for a dist dir that doesn't exist", () => {
    expect(distManifestHash(join(tmpdir(), "janus-manifest-does-not-exist"))).toBe("");
  });
});

describe("reloadEngine — build-failure path", () => {
  it("invokes git revert -m 1 <mergeSha> and leaves the live dist untouched", async () => {
    const { repo, mergeSha } = seedRepo();
    const before = readFileSync(join(repo, "engine", "dist", "cli", "janus.js"), "utf8");

    const result = await reloadEngine({
      repoRoot: repo,
      dataRoot: join(repo, "data"),
      mergeSha,
      now: "2026-07-12T00:00:00Z",
      deps: baseDeps({ runBuild: () => ({ ok: false, output: "tsc: error TS1234" }) }),
    });

    expect(result.ok).toBe(false);
    expect(result.swapped).toBe(false);
    // A revert commit exists on top of the merge — HEAD moved, tree matches HEAD~1's inverse.
    const log = git(repo, ["log", "--oneline"]);
    expect(log).toMatch(/[Rr]evert/);
    expect(readFileSync(join(repo, "engine", "dist", "cli", "janus.js"), "utf8")).toBe(before);
    const ledger = readLedger();
    expect(ledger.some((e) => e.type === "engine-reload-build-failed")).toBe(true);
  });
});

describe("reloadEngine — probe-failure path", () => {
  it("no swap, no intent written, when the pre-swap probe fails", async () => {
    const { repo, mergeSha } = seedRepo();
    const before = readFileSync(join(repo, "engine", "dist", "cli", "janus.js"), "utf8");

    const result = await reloadEngine({
      repoRoot: repo,
      dataRoot: join(repo, "data"),
      mergeSha,
      now: "2026-07-12T00:00:00Z",
      deps: baseDeps({
        runBuild: (a) => {
          writeDist(a.outDir, "console.log('new');\n");
          return { ok: true, output: "" };
        },
        probeCandidate: async () => ({ ok: false, output: "candidate never answered /api/health" }),
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.swapped).toBe(false);
    expect(readFileSync(join(repo, "engine", "dist", "cli", "janus.js"), "utf8")).toBe(before);
    expect(existsSync(reloadIntentPath())).toBe(false);
    const ledger = readLedger();
    expect(ledger.some((e) => e.type === "engine-reload-probe-failed")).toBe(true);
  });
});

describe("reloadEngine — happy path", () => {
  it("snapshots current dist, writes an HMAC'd last-good.json, writes the intent, swaps, and requests exit via the injected thunk", async () => {
    const { repo, mergeSha } = seedRepo();
    const oldHash = distManifestHash(join(repo, "engine", "dist"));
    let exitCode: number | undefined;

    const result = await reloadEngine({
      repoRoot: repo,
      dataRoot: join(repo, "data"),
      mergeSha,
      now: "2026-07-12T00:00:00Z",
      deps: baseDeps({
        runBuild: (a) => {
          writeDist(a.outDir, "console.log('new');\n");
          return { ok: true, output: "" };
        },
        probeCandidate: async () => ({ ok: true, output: "probe passed" }),
        exit: (code) => {
          exitCode = code;
        },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.swapped).toBe(true);
    expect(exitCode).toBe(0); // real process.exit is NEVER called in tests

    expect(existsSync(join(distsDir(), oldHash))).toBe(true); // banked before swap

    const lastGood = JSON.parse(readFileSync(lastGoodDistPath(), "utf8"));
    expect(lastGood.hash).toBe(oldHash);
    expect(typeof lastGood.hmac).toBe("string");
    expect(lastGood.hmac.length).toBeGreaterThan(0);

    const intent = JSON.parse(readFileSync(reloadIntentPath(), "utf8"));
    expect(intent).toMatchObject({ mergeSha, prevDistHash: oldHash, attempt: 0 });
    expect(intent.nextDistHash).toBeTruthy();

    // The swap itself: dist now contains the NEW content, matching intent.nextDistHash.
    expect(readFileSync(join(repo, "engine", "dist", "cli", "janus.js"), "utf8")).toBe("console.log('new');\n");
    expect(distManifestHash(join(repo, "engine", "dist"))).toBe(intent.nextDistHash);

    const ledger = readLedger();
    expect(ledger.some((e) => e.type === "engine-reload-swapped")).toBe(true);
  });
});

describe("selfConfirmReload", () => {
  it("clears the intent and ledgers engine-reloaded when the manifest matches nextDistHash", () => {
    const { repo } = seedRepo();
    const kc = new InMemoryKeychain();
    const distDir = join(repo, "engine", "dist");
    const nextDistHash = distManifestHash(distDir); // "we" are the new dist right now
    // A real install's ledger already has history by the time a reload
    // happens — seed one healthy entry so verifyLedger() reports ok:true
    // (an empty ledger has no HMAC key yet, which would read as ok:false
    // for reasons unrelated to what this test is checking).
    appendLedger({ type: "noop", detail: "seed" }, "2026-07-11T00:00:00Z");

    mkdirSync(join(reloadIntentPath(), ".."), { recursive: true });
    writeFileSync(
      reloadIntentPath(),
      JSON.stringify({ mergeSha: "abc123", prevDistHash: "oldhash", nextDistHash, attempt: 1 }),
    );

    const result = selfConfirmReload({ repoRoot: repo, keychain: kc, now: "2026-07-12T00:00:00Z" });

    expect(result.action).toBe("cleared");
    expect(existsSync(reloadIntentPath())).toBe(false);
    const lastGood = JSON.parse(readFileSync(lastGoodDistPath(), "utf8"));
    expect(lastGood.hash).toBe(nextDistHash);
    const ledger = readLedger();
    expect(ledger.some((e) => e.type === "engine-reloaded" && e.detail === "abc123")).toBe(true);
  });

  it("leaves the intent alone when the manifest does not match (still booting/broken)", () => {
    const { repo } = seedRepo();
    const kc = new InMemoryKeychain();

    mkdirSync(join(reloadIntentPath(), ".."), { recursive: true });
    writeFileSync(
      reloadIntentPath(),
      JSON.stringify({ mergeSha: "abc123", prevDistHash: "oldhash", nextDistHash: "not-the-real-hash", attempt: 1 }),
    );

    const result = selfConfirmReload({ repoRoot: repo, keychain: kc, now: "2026-07-12T00:00:00Z" });

    expect(result.action).toBe("none");
    expect(existsSync(reloadIntentPath())).toBe(true);
  });

  it("ledgers engine-rolled-back and clears the marker when no intent but a rollback marker exists", () => {
    const { repo } = seedRepo();
    const kc = new InMemoryKeychain();
    const markerPath = join(reloadIntentPath(), "..", "rollback.marker.json");
    writeFileSync(markerPath, JSON.stringify({ from: "newhash", to: "oldhash", ts: "2026-07-12T00:00:00Z" }));

    const result = selfConfirmReload({ repoRoot: repo, keychain: kc, now: "2026-07-12T00:00:00Z" });

    expect(result.action).toBe("rolled-back");
    expect(existsSync(markerPath)).toBe(false);
    const ledger = readLedger();
    expect(ledger.some((e) => e.type === "engine-rolled-back")).toBe(true);
  });

  it("does nothing when neither an intent nor a rollback marker exists", () => {
    const { repo } = seedRepo();
    const kc = new InMemoryKeychain();
    const result = selfConfirmReload({ repoRoot: repo, keychain: kc, now: "2026-07-12T00:00:00Z" });
    expect(result.action).toBe("none");
  });
});
