import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { appendLedger } from "./ledger.js";
import { killswitchPath } from "./paths.js";

export class KillswitchEngagedError extends Error {
  constructor(reason: string) {
    super(`Janus is paused (killswitch engaged): ${reason || "no reason given"}`);
    this.name = "KillswitchEngagedError";
  }
}

export function isPaused(): boolean {
  return existsSync(killswitchPath());
}

export function pauseReason(): string {
  const p = killswitchPath();
  return existsSync(p) ? readFileSync(p, "utf8").trim() : "";
}

export function engagePause(reason: string, now: string): void {
  const p = killswitchPath();
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${now} ${reason}\n`);
  appendLedger({ type: "pause", detail: reason, autonomyLevel: "OPERATOR" }, now);
}

export function releasePause(now: string): void {
  const p = killswitchPath();
  if (!existsSync(p)) return; // already clear — no-op, no ledger noise
  rmSync(p);
  appendLedger({ type: "resume", detail: "killswitch released", autonomyLevel: "OPERATOR" }, now);
}

// Hard-abort guard — called before every model call by the GovernedPort.
export function assertNotPaused(): void {
  if (isPaused()) throw new KillswitchEngagedError(pauseReason());
}
