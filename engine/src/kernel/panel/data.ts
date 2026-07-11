import { statSync } from "node:fs";
import { readLedger, type LedgerEntry } from "../control/ledger.js";
import { isPaused, pauseReason } from "../control/killswitch.js";
import { loadControlConfig } from "../control/config.js";
import { dayKey, loadDailySpend } from "../control/budget.js";
import { listProposals, readProposal } from "../control/proposal.js";
import { buildCases } from "../eval/cases.js";
import { runEvalSuite, gradeAgainstBaseline } from "../eval/runner.js";
import { type SuiteVerdict } from "../eval/types.js";
import { defaultBaselinePath, loadBaseline } from "../eval/baseline.js";
import { FakeAdapter } from "../model/adapters/fake.js";
import { FakeJudge } from "../eval/judge.js";
import { type Brief, buildBrief } from "../usermodel/brief.js";
import { readDial } from "../onboarding/dial.js";
import { type Realm } from "../realm.js";

export interface PanelData {
  killswitch: { paused: boolean; reason: string };
  budget: { day: string; calls: number; callCap: number; tokens: number; tokenCap: number; costUSD: number };
  coverage: { coverageRatio: number; passRate: number; pass: boolean; caseCount: number };
  proposals: { id: string; intent: string; disposition: string }[];
  ledger: LedgerEntry[];
  anticipation: Brief;
  // Autonomy dial (control/dial.json) — capability -> level (A0-A5). Optional so
  // callers/tests that build PanelData literals stay valid; gatherPanelData
  // always populates it (empty array when dial.json is absent).
  dial?: { capability: string; level: string }[];
}

type CoverageSnapshot = PanelData["coverage"];

// Memoized by the baseline file's mtime — the only runtime input to the
// deterministic eval suite (eval cases are compiled code, not data). Without
// this, every panel request re-ran the full suite: cheap standalone (~300ms)
// but a source of worker contention and flaky panel tests under parallel load,
// and in production the live daemon re-ran it every 4s forever.
let coverageCache: { mtimeMs: number; coverage: CoverageSnapshot } | undefined;

/** Test-only: clear the memoized coverage snapshot between cases. */
export function resetCoverageCache(): void {
  coverageCache = undefined;
}

async function computeCoverage(now: string): Promise<CoverageSnapshot> {
  const baselinePath = defaultBaselinePath();
  const mtimeMs = statSync(baselinePath).mtimeMs;
  if (coverageCache && coverageCache.mtimeMs === mtimeMs) {
    return coverageCache.coverage;
  }

  // Deterministic tier only — no model call (Fake adapter/judge).
  const ctx = { llm: new FakeAdapter("(panel: model unused)"), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now };
  const results = await runEvalSuite(buildCases(), ctx, { tiers: ["deterministic"] });
  const verdict = gradeAgainstBaseline(results, loadBaseline(baselinePath));
  const coverage: CoverageSnapshot = { coverageRatio: verdict.coverageRatio, passRate: verdict.passRate, pass: verdict.pass, caseCount: results.length };
  coverageCache = { mtimeMs, coverage };
  return coverage;
}

export async function gatherPanelData(dataRoot: string, now: string, realm: Realm = "business"): Promise<PanelData> {
  const cfg = loadControlConfig(dataRoot);
  const day = dayKey(now);
  const spend = loadDailySpend(dataRoot, day);

  const coverage = await computeCoverage(now);

  const proposals = listProposals(dataRoot).map((id) => {
    const p = readProposal(dataRoot, id);
    return { id: p.id, intent: p.intent, disposition: p.disposition ?? "(unknown)" };
  });

  return {
    killswitch: { paused: isPaused(dataRoot), reason: pauseReason(dataRoot) },
    budget: { day, calls: spend.calls, callCap: cfg.budget.dailyCallCap, tokens: spend.tokens, tokenCap: cfg.budget.dailyTokenCap, costUSD: spend.costUSD },
    coverage,
    proposals,
    ledger: readLedger(dataRoot).slice(-50),
    anticipation: buildBrief(dataRoot, realm, now),
    dial: readDial(dataRoot),
  };
}
