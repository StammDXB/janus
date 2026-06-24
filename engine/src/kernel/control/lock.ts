import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export interface LockInfo { holder: string; ts: string; pid: number; }

export class LockHeldError extends Error {
  constructor(holder: string, ts: string) {
    super(`memory/index/worktree lock held by ${holder} since ${ts}`);
    this.name = "LockHeldError";
  }
}

export function lockPath(dataRoot: string): string {
  return join(dataRoot, "control", "LOCK");
}

export function readLock(dataRoot: string): LockInfo | null {
  const p = lockPath(dataRoot);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf8")) as LockInfo; } catch { return null; }
}

// A signal-0 kill probes liveness: ESRCH = no such process; EPERM = exists, not ours.
function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

export function isLocked(dataRoot: string): boolean {
  const info = readLock(dataRoot);
  return info ? pidAlive(info.pid) : false;
}

export function acquireLock(dataRoot: string, holder: string, now: string): void {
  const p = lockPath(dataRoot);
  mkdirSync(dirname(p), { recursive: true });
  const payload = JSON.stringify({ holder, ts: now, pid: process.pid }) + "\n";
  try {
    const fd = openSync(p, "wx"); // O_CREAT|O_EXCL — atomic; throws EEXIST if already present
    try { writeSync(fd, payload); } finally { closeSync(fd); }
    return;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    // EEXIST is expected when the lock file is already present — fall through to stale check
  }
  // File exists. Reclaim ONLY if the recorded holder's pid is dead.
  const existing = readLock(dataRoot);
  if (existing && pidAlive(existing.pid)) throw new LockHeldError(existing.holder, existing.ts);
  rmSync(p, { force: true });
  // Re-create exclusively: if a racer recreated the file between rmSync and here, this throws
  // EEXIST and we fail closed rather than overwriting the racer's lock.
  const fd = openSync(p, "wx");
  try { writeSync(fd, payload); } finally { closeSync(fd); }
}

export function releaseLock(dataRoot: string): void {
  const p = lockPath(dataRoot);
  if (existsSync(p)) rmSync(p);
}

export async function withLock<T>(
  dataRoot: string, holder: string, now: string, fn: () => Promise<T>,
): Promise<T> {
  acquireLock(dataRoot, holder, now);
  try { return await fn(); } finally { releaseLock(dataRoot); }
}
