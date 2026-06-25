import { readLedger, type LedgerEntry } from "../control/ledger.js";
import {
  ANTICIPATION_OUTCOME, ANTICIPATION_SURFACED,
  ANTICIPATION_WORK_OPEN, ANTICIPATION_WORK_ADVANCED,
} from "./events.js";
import type { Realm } from "../realm.js";

const DEFAULT_WINDOW_DAYS = 7;
export const LEAD_TARGET_MS = 24 * 60 * 60 * 1000; // 24h of lead = full lead score

export interface AnticipationMetrics {
  windowDays: number;
  now: string;
  readiness: number | null;
  acceptance: number | null;
  leadTimeMs: number | null;
  leadScore: number | null;
  continuity: number | null;
  silence: number | null;
  counts: {
    needs: number; ready: number; judged: number; accepted: number;
    surfaced: number; welcome: number; openWork: number; advancedWork: number;
  };
}

interface OutcomePayload { ready?: boolean; verdict?: string; leadMs?: number | null }
interface SurfacedPayload { welcome?: boolean }
interface WorkPayload { workItemId?: string }

function payloadOf<T>(e: LedgerEntry): T {
  return (e.payload ?? {}) as T;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function computeMetrics(
  dataRoot: string, now: string, opts?: { windowDays?: number; realm?: Realm },
): AnticipationMetrics {
  const windowDays = opts?.windowDays ?? DEFAULT_WINDOW_DAYS;
  const nowMs = Date.parse(now);
  const cutoffMs = nowMs - windowDays * 86_400_000;
  // Half-open-above window [now - windowDays, now]: bounded BELOW by the cutoff and
  // ABOVE by `now`, so passing an earlier `now` yields a clean prior window (the
  // window-over-window trend depends on the two windows being disjoint).
  const windowedEntries = readLedger(dataRoot).filter((e) => {
    const t = Date.parse(e.ts);
    return t >= cutoffMs && t <= nowMs;
  });
  // When a realm is specified, restrict to events from that realm only.
  // When omitted, behavior is unchanged (global) — existing callers stay byte-identical.
  const entries = opts?.realm
    ? windowedEntries.filter((e) => e.payload?.realm === opts.realm)
    : windowedEntries;

  const outcomes = entries.filter((e) => e.type === ANTICIPATION_OUTCOME);
  const needs = outcomes.length;
  const ready = outcomes.filter((e) => payloadOf<OutcomePayload>(e).ready === true).length;
  const judged = outcomes.filter((e) => {
    const v = payloadOf<OutcomePayload>(e).verdict;
    return v === "accepted" || v === "edited" || v === "ignored";
  });
  const accepted = judged.filter((e) => payloadOf<OutcomePayload>(e).verdict === "accepted").length;
  const leads = outcomes
    .filter((e) => {
      const p = payloadOf<OutcomePayload>(e);
      return p.ready === true && typeof p.leadMs === "number";
    })
    .map((e) => payloadOf<OutcomePayload>(e).leadMs as number);

  const surfacedEvents = entries.filter((e) => e.type === ANTICIPATION_SURFACED);
  const surfaced = surfacedEvents.length;
  const welcome = surfacedEvents.filter((e) => payloadOf<SurfacedPayload>(e).welcome === true).length;

  const openIds = new Set(
    entries.filter((e) => e.type === ANTICIPATION_WORK_OPEN)
      .map((e) => payloadOf<WorkPayload>(e).workItemId)
      .filter((id): id is string => typeof id === "string"),
  );
  const advancedIds = new Set(
    entries.filter((e) => e.type === ANTICIPATION_WORK_ADVANCED)
      .map((e) => payloadOf<WorkPayload>(e).workItemId)
      .filter((id): id is string => typeof id === "string"),
  );
  const advancedOpen = [...advancedIds].filter((id) => openIds.has(id)).length;

  const leadTimeMs = leads.length ? median(leads) : null;

  return {
    windowDays, now,
    readiness: needs ? ready / needs : null,
    acceptance: judged.length ? accepted / judged.length : null,
    leadTimeMs,
    leadScore: leadTimeMs === null ? null : clamp01(leadTimeMs / LEAD_TARGET_MS),
    continuity: openIds.size ? advancedOpen / openIds.size : null,
    silence: surfaced ? welcome / surfaced : null,
    counts: {
      needs, ready, judged: judged.length, accepted,
      surfaced, welcome, openWork: openIds.size, advancedWork: advancedIds.size,
    },
  };
}
