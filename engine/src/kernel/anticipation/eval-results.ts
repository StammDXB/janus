import type { EvalResult } from "../eval/types.js";
import { computeMetrics, type AnticipationMetrics } from "./metrics.js";

function pct(x: number): string {
  return `${(x * 100).toFixed(0)}%`;
}

function humanMs(ms: number | null): string {
  if (ms === null) return "n/a";
  const h = ms / 3_600_000;
  return h >= 1 ? `${h.toFixed(1)}h` : `${(ms / 60_000).toFixed(0)}m`;
}

export function buildAnticipationResults(
  dataRoot: string, now: string, opts?: { windowDays?: number },
): EvalResult[] {
  const m: AnticipationMetrics = computeMetrics(dataRoot, now, opts);
  const out: EvalResult[] = [];
  const push = (idSuffix: string, score: number | null, detail: string): void => {
    if (score === null) return; // insufficient data → don't assert → saveBaseline merge preserves the floor
    out.push({ id: `anticipation:${idSuffix}`, dimension: "anticipation", tier: "deterministic", score, pass: true, detail });
  };
  push("readiness", m.readiness, `readiness ${m.readiness === null ? "n/a" : pct(m.readiness)} (${m.counts.ready}/${m.counts.needs} needs ready)`);
  push("acceptance", m.acceptance, `acceptance ${m.acceptance === null ? "n/a" : pct(m.acceptance)} (${m.counts.accepted}/${m.counts.judged} accepted unedited)`);
  push("lead-time", m.leadScore, `lead score ${m.leadScore === null ? "n/a" : pct(m.leadScore)} (median ${humanMs(m.leadTimeMs)})`);
  push("continuity", m.continuity, `continuity ${m.continuity === null ? "n/a" : pct(m.continuity)} (${m.counts.advancedWork}/${m.counts.openWork} advanced)`);
  push("silence", m.silence, `silence ${m.silence === null ? "n/a" : pct(m.silence)} (${m.counts.welcome}/${m.counts.surfaced} welcome)`);
  return out;
}
