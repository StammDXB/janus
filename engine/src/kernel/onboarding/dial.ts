import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Per-capability A0-A5 dial. A0 = full-gate/forbidden-at-AUTO, A1 = PROPOSE, A3 = AUTO.
// Matches the locked autonomy model: self-build/integration PROPOSE; reflect/reindex/backup AUTO;
// external-send/spend/delete/cross-realm/constitution gated.
const DEFAULT_CAPABILITIES = {
  "skill-author-ephemeral": "A2",
  "skill-promote-durable": "A1",
  "integration-activate": "A1",
  "integration-install": "A0",
  "reflect": "A3",
  "reindex": "A3",
  "backup": "A3",
  "external-send": "A0",
  "spend": "A0",
  "data-delete": "A0",
  "cross-realm": "A0",
  "constitution-amend": "A0",
} as const;

export function dialPath(dataRoot: string): string {
  return join(dataRoot, "control", "dial.json");
}

export function writeDial(dataRoot: string, now: string): string {
  const p = dialPath(dataRoot);
  mkdirSync(dirname(p), { recursive: true });
  const dial = { version: 1, updated: now, capabilities: { ...DEFAULT_CAPABILITIES } };
  writeFileSync(p, JSON.stringify(dial, null, 2) + "\n");
  return p;
}
