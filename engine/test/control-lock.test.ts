import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  acquireLock, releaseLock, isLocked, readLock, withLock, lockPath, LockHeldError,
} from "../src/kernel/control/lock.js";

const NOW = "2026-06-23T10:00:00Z";

describe("BC11 single-writer lock", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "janus-lock-")); });

  it("acquires, reports held, releases", () => {
    expect(isLocked(dir)).toBe(false);
    acquireLock(dir, "cli:remember", NOW);
    expect(isLocked(dir)).toBe(true);
    expect(readLock(dir)?.holder).toBe("cli:remember");
    releaseLock(dir);
    expect(isLocked(dir)).toBe(false);
  });

  it("refuses a second live holder", () => {
    acquireLock(dir, "job:reflect", NOW);
    expect(() => acquireLock(dir, "cli:remember", NOW)).toThrow(LockHeldError);
  });

  it("reclaims a stale lock whose pid is dead", () => {
    mkdirSync(dirname(lockPath(dir)), { recursive: true });
    writeFileSync(lockPath(dir), JSON.stringify({ holder: "ghost", ts: NOW, pid: 2147483646 }) + "\n");
    expect(isLocked(dir)).toBe(false); // dead pid → not really locked
    expect(() => acquireLock(dir, "cli:remember", NOW)).not.toThrow();
    expect(readLock(dir)?.holder).toBe("cli:remember");
  });

  it("withLock holds during fn and releases after", async () => {
    let heldInside = false;
    await withLock(dir, "job:reflect", NOW, async () => { heldInside = isLocked(dir); });
    expect(heldInside).toBe(true);
    expect(isLocked(dir)).toBe(false);
  });
});

// Atomicity regression tests — verify O_EXCL exclusive-create semantics.
// NOTE: the TOCTOU race is a multi-process timing issue that cannot be reproduced
// in a single-process test. These tests are defense-in-depth regressions confirming:
// (a) the lock file is exclusive (a raw openSync wx throws EEXIST while held), and
// (b) the release-then-reacquire cycle works correctly after the O_EXCL rewrite.
describe("acquireLock atomicity", () => {
  it("refuses a second acquire while the live holder holds it, reacquirable after release", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-lock-"));
    acquireLock(d, "a", NOW);
    expect(() => acquireLock(d, "b", NOW)).toThrow(LockHeldError);
    releaseLock(d);
    expect(() => acquireLock(d, "c", NOW)).not.toThrow();
  });

  it("lock file is exclusive while held — a concurrent openSync wx throws EEXIST", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-lock-"));
    acquireLock(d, "holder", NOW);
    const p = lockPath(d);
    // This is the O_EXCL proof: the lock file is present and exclusively created.
    // Any process attempting a raw exclusive-create on the same path will fail with EEXIST.
    expect(() => {
      const fd = openSync(p, "wx"); // would succeed if file absent; EEXIST if present
      closeSync(fd); // only reached if openSync didn't throw
    }).toThrow(/EEXIST/);
    releaseLock(d);
  });

  it("stale-lock reclaim does not throw even though it uses exclusive re-create internally", () => {
    const d = mkdtempSync(join(tmpdir(), "janus-lock-"));
    mkdirSync(dirname(lockPath(d)), { recursive: true });
    writeFileSync(lockPath(d), JSON.stringify({ holder: "ghost", ts: NOW, pid: 2147483646 }) + "\n");
    // The reclaim path: rmSync then openSync wx. Must not surface EEXIST to caller.
    expect(() => acquireLock(d, "new-holder", NOW)).not.toThrow();
    expect(readLock(d)?.holder).toBe("new-holder");
  });
});
