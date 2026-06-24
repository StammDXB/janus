import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { appendLedger } from "./ledger.js";

export class KillswitchEngagedError extends Error {
  constructor(reason: string) {
    super(`Janus is paused (killswitch engaged): ${reason || "no reason given"}`);
    this.name = "KillswitchEngagedError";
  }
}

export function pausePath(dataRoot: string): string {
  return join(dataRoot, "control", "PAUSE");
}

export function isPaused(dataRoot: string): boolean {
  return existsSync(pausePath(dataRoot));
}

export function pauseReason(dataRoot: string): string {
  const p = pausePath(dataRoot);
  return existsSync(p) ? readFileSync(p, "utf8").trim() : "";
}

export function engagePause(dataRoot: string, reason: string, now: string): void {
  const p = pausePath(dataRoot);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${now} ${reason}\n`);
  appendLedger(dataRoot, { type: "pause", detail: reason, autonomyLevel: "OPERATOR" }, now);
}

export function releasePause(dataRoot: string, now: string): void {
  const p = pausePath(dataRoot);
  if (!existsSync(p)) return; // already clear — no-op, no ledger noise
  rmSync(p);
  appendLedger(dataRoot, { type: "resume", detail: "killswitch released", autonomyLevel: "OPERATOR" }, now);
}

// Hard-abort guard — called before every model call by the GovernedPort.
export function assertNotPaused(dataRoot: string): void {
  if (isPaused(dataRoot)) throw new KillswitchEngagedError(pauseReason(dataRoot));
}
