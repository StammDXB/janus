import type { Baseline, EvalCase, EvalContext, EvalResult, EvalTier, SuiteVerdict } from "./types.js";

const DEFAULT_EPSILON = 0.05;
const AVG_BAR = 0.85;
const PASS_RATE_BAR = 0.75;

export function gradeAgainstBaseline(
  results: EvalResult[],
  baseline: Baseline,
  opts?: { epsilon?: number },
): SuiteVerdict {
  const epsilon = opts?.epsilon ?? DEFAULT_EPSILON;

  // Never-downgrade applies to EVERY result, including anticipation metrics.
  const regressions = results
    .filter((res) => baseline[res.id] !== undefined && res.score < baseline[res.id] - epsilon)
    .map((res) => ({ id: res.id, baseline: baseline[res.id], score: res.score }));

  // The absolute quality bar + coverage report measure behavioral cases only.
  // Anticipation metrics (live user-model rates) legitimately start low and are
  // gated by never-downgrade, NOT by the absolute bar — so exclude them here.
  const gradeable = results.filter((res) => res.dimension !== "anticipation");
  const count = gradeable.length;
  const averageScore = count === 0 ? 0 : gradeable.reduce((s, r) => s + r.score, 0) / count;
  const passRate = count === 0 ? 0 : gradeable.filter((r) => r.pass).length / count;

  const ungatedCaseIds = gradeable
    .filter((res) => baseline[res.id] === undefined)
    .map((res) => res.id);
  const coverageRatio = count === 0 ? 1 : (count - ungatedCaseIds.length) / count;

  const noRegression = regressions.length === 0;
  const meetsQualityBar = averageScore >= AVG_BAR && passRate >= PASS_RATE_BAR;

  return {
    noRegression,
    meetsQualityBar,
    pass: noRegression && meetsQualityBar,
    averageScore,
    passRate,
    ungatedCaseIds,
    coverageRatio,
    regressions,
    results: [...results],
  };
}

export async function runEvalSuite(
  cases: EvalCase[],
  ctx: EvalContext,
  opts: { tiers: EvalTier[] },
): Promise<EvalResult[]> {
  const selected = cases.filter((c) => opts.tiers.includes(c.tier));
  const results: EvalResult[] = [];
  for (const c of selected) {
    let outcome: { score: number; pass: boolean; detail: string };
    try {
      outcome = await c.run(ctx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      outcome = { score: 0, pass: false, detail: `threw: ${msg}` };
    }
    results.push({ id: c.id, dimension: c.dimension, tier: c.tier, capability: c.capability, ...outcome });
  }
  return results;
}

export function requireCoverage(
  capabilityId: string,
  results: EvalResult[],
  baseline: Baseline,
): { covered: boolean; reason: string } {
  const forCap = results.filter((r) => r.capability === capabilityId);
  if (forCap.length === 0) {
    return { covered: false, reason: `no eval-case found for capability "${capabilityId}"` };
  }
  const baselined = forCap.filter((r) => baseline[r.id] !== undefined);
  if (baselined.length === 0) {
    return { covered: false, reason: `capability "${capabilityId}" has eval-case(s) but none has a recorded baseline` };
  }
  if (!baselined.some((r) => r.pass)) {
    return { covered: false, reason: `capability "${capabilityId}" has baselined eval-case(s) but none passed` };
  }
  return { covered: true, reason: `capability "${capabilityId}" covered by a baselined, passing eval-case` };
}
