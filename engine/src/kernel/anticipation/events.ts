import { appendLedger, type LedgerEntry } from "../control/ledger.js";
import { containsSecret } from "../memory/gate.js";
import type { Realm } from "../realm.js";

export const ANTICIPATION_PREDICTION = "anticipation-prediction";
export const ANTICIPATION_PREPARED = "anticipation-prepared";
export const ANTICIPATION_SURFACED = "anticipation-surfaced";
export const ANTICIPATION_OUTCOME = "anticipation-outcome";
export const ANTICIPATION_WORK_OPEN = "anticipation-work-open";
export const ANTICIPATION_WORK_ADVANCED = "anticipation-work-advanced";

export type AnticipationVerdict = "accepted" | "edited" | "ignored" | "none";

function assertRealm(realm: Realm): void {
  if (realm !== "business" && realm !== "personal") {
    throw new Error(`anticipation: realm must be business|personal, got "${realm}"`);
  }
}

function assertNoSecret(text: string, field: string): void {
  if (containsSecret(text)) {
    throw new Error(`anticipation: secret detected in ${field} — refused`);
  }
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function recordPrediction(
  dataRoot: string,
  p: { predictionId: string; realm: Realm; need: string; confidence: number; kind: string },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  assertNoSecret(p.need, "need");
  assertNoSecret(p.kind, "kind");
  return appendLedger(dataRoot, {
    type: ANTICIPATION_PREDICTION,
    detail: `${p.realm}: ${p.need}`,
    autonomyLevel: "AUTO",
    payload: { predictionId: p.predictionId, realm: p.realm, need: p.need, confidence: clamp01(p.confidence), kind: p.kind },
  }, now);
}

export function recordPrepared(
  dataRoot: string,
  p: { predictionId: string; realm: Realm; outboxId: string },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  return appendLedger(dataRoot, {
    type: ANTICIPATION_PREPARED,
    detail: `${p.realm}: prepared ${p.outboxId} for ${p.predictionId}`,
    autonomyLevel: "AUTO",
    payload: { predictionId: p.predictionId, realm: p.realm, outboxId: p.outboxId, preparedAt: now },
  }, now);
}

export function recordSurfaced(
  dataRoot: string,
  p: { predictionId?: string; realm: Realm; welcome: boolean },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  return appendLedger(dataRoot, {
    type: ANTICIPATION_SURFACED,
    detail: `${p.realm}: surfaced (welcome=${p.welcome})`,
    autonomyLevel: "AUTO",
    payload: { predictionId: p.predictionId ?? null, realm: p.realm, welcome: p.welcome, surfacedAt: now },
  }, now);
}

export function recordOutcome(
  dataRoot: string,
  p: { predictionId?: string; realm: Realm; ready: boolean; verdict: AnticipationVerdict; leadMs?: number },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  return appendLedger(dataRoot, {
    type: ANTICIPATION_OUTCOME,
    detail: `${p.realm}: need ${p.ready ? "READY" : "MISSED"} (${p.verdict})`,
    autonomyLevel: "AUTO",
    payload: { predictionId: p.predictionId ?? null, realm: p.realm, ready: p.ready, verdict: p.verdict, leadMs: p.leadMs ?? null },
  }, now);
}

export function recordWorkOpen(
  dataRoot: string,
  p: { workItemId: string; realm: Realm },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  return appendLedger(dataRoot, {
    type: ANTICIPATION_WORK_OPEN,
    detail: `${p.realm}: work open ${p.workItemId}`,
    autonomyLevel: "AUTO",
    payload: { workItemId: p.workItemId, realm: p.realm },
  }, now);
}

export function recordWorkAdvanced(
  dataRoot: string,
  p: { workItemId: string; realm: Realm },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  return appendLedger(dataRoot, {
    type: ANTICIPATION_WORK_ADVANCED,
    detail: `${p.realm}: work advanced ${p.workItemId}`,
    autonomyLevel: "AUTO",
    payload: { workItemId: p.workItemId, realm: p.realm },
  }, now);
}

export const ANTICIPATION_RUN = "anticipation-run";

export function recordAnticipationRun(
  dataRoot: string,
  p: { realm: Realm; predicted: number; preparedOutboxId: string | null },
  now: string,
): LedgerEntry {
  assertRealm(p.realm);
  return appendLedger(dataRoot, {
    type: ANTICIPATION_RUN,
    detail: `${p.realm}: predicted ${p.predicted}, prepared ${p.preparedOutboxId ?? "none"}`,
    autonomyLevel: "AUTO",
    payload: { realm: p.realm, predicted: p.predicted, preparedOutboxId: p.preparedOutboxId },
  }, now);
}
