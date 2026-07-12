// engine/src/kernel/anticipation/attention.ts
// The attention governor: decides whether an unattended anticipate job may
// push a brief into the owner's chat as a new thread. Three fail-closed
// gates, evaluated in order — the first tripped gate wins:
//   1. empty-brief    — nothing worth surfacing today (the PASSING quiet day)
//   2. daily-cap      — at most BRIEF_DAILY_CAP pushes/day per realm
//   3. silence-breaker — computeMetrics.silence is unhealthy; stop pushing
// Deliberately does NOT record ANTICIPATION_SURFACED — surfaced/welcome stays
// judgment-tied (recorded only by the panel feedback action), so this
// governor never moves metrics.silence's own semantics or any existing
// eval/metrics baseline (D5).
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now`
// is a param throughout. Immutability: no mutation anywhere.
import { readLedger } from "../control/ledger.js";
import { dayKey } from "../control/budget.js";
import { computeMetrics } from "./metrics.js";
import type { Realm } from "../realm.js";
import type { Brief } from "../usermodel/brief.js";

export const BRIEF_POSTED = "brief-posted";
export const BRIEF_SKIPPED = "brief-skipped";
export const BRIEF_DAILY_CAP = 1;
export const SILENCE_BREAKER_MIN_SURFACED = 4;
export const SILENCE_BREAKER_THRESHOLD = 0.5;

export type BriefDecision =
  | { post: true }
  | { post: false; reason: "empty-brief" | "daily-cap" | "silence-breaker" };

function postedTodayCount(realm: Realm, today: string): number {
  return readLedger().filter(
    (e) => e.type === BRIEF_POSTED && e.payload?.realm === realm && dayKey(e.ts) === today,
  ).length;
}

function silenceBreakerTripped(dataRoot: string, realm: Realm, now: string): boolean {
  const metrics = computeMetrics(dataRoot, now, { realm });
  return (
    metrics.silence !== null &&
    metrics.counts.surfaced >= SILENCE_BREAKER_MIN_SURFACED &&
    metrics.silence < SILENCE_BREAKER_THRESHOLD
  );
}

export function decideBriefPost(dataRoot: string, realm: Realm, brief: Brief, now: string): BriefDecision {
  if (brief.items.length === 0) return { post: false, reason: "empty-brief" };
  if (postedTodayCount(realm, dayKey(now)) >= BRIEF_DAILY_CAP) return { post: false, reason: "daily-cap" };
  if (silenceBreakerTripped(dataRoot, realm, now)) return { post: false, reason: "silence-breaker" };
  return { post: true };
}
