import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Per-capability A0-A5 dial. A0 = full-gate/forbidden-at-AUTO, A1 = PROPOSE, A3 = AUTO.
// Declared autonomy posture (operator-chosen): routine self-build runs AUTO;
// durable promotion still PROPOSEs; the irreversible / wallet / privacy classes
// (external-send, spend, delete, cross-realm, constitution) always gate.
//
// NOTE: this dial is currently DECLARATIVE — it states the intended posture and
// is surfaced to the operator and to Janus. Enforcement is per-action at each
// site (tool.autonomy gating, the promotion gate, the governed killswitch/budget
// port), not a central read of this file.
const DEFAULT_CAPABILITIES = {
  "skill-author-ephemeral": "A3",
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
