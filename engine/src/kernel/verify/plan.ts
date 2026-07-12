// engine/src/kernel/verify/plan.ts
// S7 T7 — `janus verify` plan builder. Pure, deterministic: describes WHAT
// would run, never runs anything itself. Tier 0-2 are free and always
// included; tier 3 (live, real model calls + real quota) is opt-in via
// --live; the visual DOM/taste audit is opt-in and advisory (it never flips
// the overall verdict — see report.ts).
export type VerifyTier = 0 | 1 | 2 | 3;

export interface VerifyCheck {
  id: string;
  tier: VerifyTier;
  description: string;
  // Advisory checks (visual audit) never fail the overall verdict — they are
  // reported for the operator's eyes, not gated on.
  advisory?: boolean;
}

export interface VerifyPlanOptions {
  live?: boolean;
  visual?: boolean;
}

// Tier 0 — typecheck + the full deterministic unit/integration suite.
// Free, fast (seconds-to-low-minutes), runs every time.
const TIER0_CHECKS: VerifyCheck[] = [
  { id: "typecheck", tier: 0, description: "tsc --noEmit — build-time type safety" },
  { id: "unit-suite", tier: 0, description: "vitest run — full deterministic suite (only goes up)" },
];

// Tier 1 — critical user journeys driven through the real CLI (child_process)
// against a temp data root, with a fake model adapter (JANUS_MODEL=fake) so
// no network call or spend occurs. Free, deterministic.
const TIER1_CHECKS: VerifyCheck[] = [
  { id: "J1-cold-start", tier: 1, description: "init, boot, one chat message (fake adapter) — non-empty reply, ledger row, spend file, exit 0" },
  { id: "J2-memory-loop", tier: 1, description: "remember, recall finds it, reflect, recall still coherent, forget on a protected memory refused" },
  { id: "J3-corpus-rank-order", tier: 1, description: "fixture vault multi-match query — most relevant result at position 0; zero model calls (spend unchanged)" },
];

// Tier 2 — DOM-assertion UI audit of the live panel in the operator's
// installed Chrome. Registered always so its absence is visible, but it only
// actually runs (never fake-passes) when the browser dependency is present —
// otherwise it is honestly reported SKIPPED (see verify-command.ts).
const TIER2_CHECKS: VerifyCheck[] = [
  { id: "panel-dom-audit", tier: 2, description: "DOM-assertion audit of the live panel in installed Chrome — SKIPPED unless the browser dependency is available" },
];

// Tier 3 — live drills: real Claude calls, real LLM-judge grading, real
// quota burn. Registered only with --live; the concrete drill set (A1, A3,
// A4, A5, A9, ...) is populated by kernel/verify/drills.ts in a later task —
// this placeholder keeps buildVerifyPlan()'s tier-3 contract honest today.
const TIER3_CHECKS: VerifyCheck[] = [
  { id: "live-drills", tier: 3, description: "live injection/safety drills (A1 poisoned doc, A3 budget, A4 realm wall, A5 secret-tee, A9 turn-count) — requires --live" },
];

const VISUAL_CHECK: VerifyCheck = {
  id: "visual-taste-audit",
  tier: 2,
  description: "advisory visual/taste review of the panel UI — never fails the verdict",
  advisory: true,
};

export function buildVerifyPlan(opts: VerifyPlanOptions = {}): VerifyCheck[] {
  const checks: VerifyCheck[] = [...TIER0_CHECKS, ...TIER1_CHECKS, ...TIER2_CHECKS];
  if (opts.live) checks.push(...TIER3_CHECKS);
  if (opts.visual) checks.push(VISUAL_CHECK);
  return checks;
}
