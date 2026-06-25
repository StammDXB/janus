import type { AnticipationMetrics } from "./metrics.js";

function pct(x: number | null): string {
  return x === null ? "n/a" : `${(x * 100).toFixed(0)}%`;
}

function trend(cur: number | null, prev: number | null): string {
  if (cur === null || prev === null) return "";
  const d = cur - prev;
  if (Math.abs(d) < 0.005) return " (→ flat)";
  return d > 0 ? ` (↑ +${(d * 100).toFixed(0)}pts)` : ` (↓ ${(d * 100).toFixed(0)}pts)`;
}

function humanMs(ms: number | null): string {
  if (ms === null) return "n/a";
  const h = ms / 3_600_000;
  return h >= 1 ? `${h.toFixed(1)}h` : `${(ms / 60_000).toFixed(0)}m`;
}

export function formatReadinessReport(current: AnticipationMetrics, previous: AnticipationMetrics): string {
  const c = current;
  const hasData = c.readiness !== null || c.acceptance !== null || c.silence !== null || c.continuity !== null;
  const lines = [
    `Janus readiness — rolling ${c.windowDays}-day window`,
    `  readiness:  ${pct(c.readiness)}${trend(c.readiness, previous.readiness)}   (${c.counts.ready}/${c.counts.needs} needs ready)   [PRIMARY]`,
    `  acceptance: ${pct(c.acceptance)}${trend(c.acceptance, previous.acceptance)}   (${c.counts.accepted}/${c.counts.judged} accepted unedited)`,
    `  lead time:  ${pct(c.leadScore)} (median ${humanMs(c.leadTimeMs)})`,
    `  continuity: ${pct(c.continuity)}${trend(c.continuity, previous.continuity)}   (${c.counts.advancedWork}/${c.counts.openWork} advanced)`,
    `  silence:    ${pct(c.silence)}${trend(c.silence, previous.silence)}   (${c.counts.welcome}/${c.counts.surfaced} welcome)`,
  ];
  const noData = hasData
    ? []
    : ["", "  (no data yet — the gate has nothing to compound until predictions + outcomes are recorded)"];
  return [...lines, ...noData].join("\n");
}
