import { readLedger, type LedgerEntry } from "../control/ledger.js";
import { isPaused, pauseReason } from "../control/killswitch.js";
import { loadControlConfig } from "../control/config.js";
import { dayKey, loadDailySpend } from "../control/budget.js";
import { listProposals, readProposal } from "../control/proposal.js";
import { buildCases } from "../eval/cases.js";
import { runEvalSuite, gradeAgainstBaseline } from "../eval/runner.js";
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

export async function gatherPanelData(dataRoot: string, now: string, realm: Realm = "business"): Promise<PanelData> {
  const cfg = loadControlConfig(dataRoot);
  const day = dayKey(now);
  const spend = loadDailySpend(dataRoot, day);

  // Coverage: deterministic tier only — no model call (Fake adapter/judge).
  const ctx = { llm: new FakeAdapter("(panel: model unused)"), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now };
  const results = await runEvalSuite(buildCases(), ctx, { tiers: ["deterministic"] });
  const verdict = gradeAgainstBaseline(results, loadBaseline(defaultBaselinePath()));

  const proposals = listProposals(dataRoot).map((id) => {
    const p = readProposal(dataRoot, id);
    return { id: p.id, intent: p.intent, disposition: p.disposition ?? "(unknown)" };
  });

  return {
    killswitch: { paused: isPaused(dataRoot), reason: pauseReason(dataRoot) },
    budget: { day, calls: spend.calls, callCap: cfg.budget.dailyCallCap, tokens: spend.tokens, tokenCap: cfg.budget.dailyTokenCap, costUSD: spend.costUSD },
    coverage: { coverageRatio: verdict.coverageRatio, passRate: verdict.passRate, pass: verdict.pass, caseCount: results.length },
    proposals,
    ledger: readLedger(dataRoot).slice(-50),
    anticipation: buildBrief(dataRoot, realm, now),
    dial: readDial(dataRoot),
  };
}
