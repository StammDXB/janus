import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readLedger, type LedgerEntry } from "../control/ledger.js";
import { isPaused, pauseReason } from "../control/killswitch.js";
import { loadControlConfig } from "../control/config.js";
import { loadWebAllowlist } from "../web/allowlist.js";
import { dayKey, loadDailySpend } from "../control/budget.js";
import { listProposals, readProposal } from "../control/proposal.js";
import { candidatePidPath, engineProposalsDir, tokenSecretPath } from "../control/paths.js";
import { type KeychainPort, MacKeychain } from "../control/keychain.js";
import { EngineProposalTamperedError, readEngineProposal } from "../selfrepair/proposal.js";
import type { VerifyEvidence } from "../selfrepair/verify.js";
import { buildCases } from "../eval/cases.js";
import { runEvalSuite, gradeAgainstBaseline } from "../eval/runner.js";
import { type SuiteVerdict } from "../eval/types.js";
import { defaultBaselinePath, loadBaseline } from "../eval/baseline.js";
import { FakeAdapter } from "../model/adapters/fake.js";
import { FakeJudge } from "../eval/judge.js";
import { type Brief, buildBrief } from "../usermodel/brief.js";
import { readDial } from "../onboarding/dial.js";
import { type Realm } from "../realm.js";

// One card per stored EngineProposal (selfrepair/proposal.ts), Task 12. A
// tampered/unverifiable record is surfaced with `tampered: true` and every
// other field omitted — the panel must never render a diff, evidence, or an
// Approve button (data-diff-sha) sourced from a record that failed its HMAC
// check. `candidateUrl` is set only when `candidate.pid.json` (written by
// `janus engine try`) currently names this proposal id.
export interface EngineProposalCard {
  id: string;
  tampered: boolean;
  intent?: string;
  diff?: string;
  diffSha256?: string;
  evidence?: VerifyEvidence;
  disposition?: string;
  candidateUrl?: string;
}

export interface PanelData {
  killswitch: { paused: boolean; reason: string };
  budget: { day: string; calls: number; callCap: number; tokens: number; tokenCap: number; costUSD: number; costCap: number };
  // Governed web-fetch state (S7): webEnabled flag + the host allowlist. Mirrors
  // `janus web enable|disable|allow|list` (cli/web-command.ts) surfaced in the cockpit.
  web: { enabled: boolean; hosts: string[] };
  coverage: { coverageRatio: number; passRate: number; pass: boolean; caseCount: number };
  proposals: { id: string; intent: string; disposition: string }[];
  ledger: LedgerEntry[];
  anticipation: Brief;
  // Autonomy dial (control/dial.json) — capability -> level (A0-A5). Optional so
  // callers/tests that build PanelData literals stay valid; gatherPanelData
  // always populates it (empty array when dial.json is absent).
  dial?: { capability: string; level: string }[];
  // Engine self-repair proposals (Task 12). Optional for the same reason
  // `dial` is: existing hand-built PanelData test fixtures stay valid without
  // updating every one of them. gatherPanelData always populates it (empty
  // array when the engine-proposals vault dir is absent).
  engineProposals?: EngineProposalCard[];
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

interface CandidateMarker { pid: number; proposalId: string; port: number }

function readCandidateMarker(): CandidateMarker | null {
  try {
    return JSON.parse(readFileSync(candidatePidPath(), "utf8")) as CandidateMarker;
  } catch {
    return null; // absent or malformed — no live candidate, not an error
  }
}

// Read-only derivation of the panel's own loopback token (mirrors
// panel/token.ts's `generatePanelToken(seed)`, duplicated locally rather than
// imported: token.ts -> server-core.ts -> data.ts would close an import
// cycle back into this module). Never mints a seed here — by the time any
// engine proposal is on-screen the live `panel serve` process has already
// called the real resolvePanelToken() at startup, so the seed file exists.
function resolvePanelTokenReadOnly(): string {
  const p = tokenSecretPath();
  if (!existsSync(p)) return "";
  const seed = readFileSync(p, "utf8").trim();
  if (!seed) return "";
  return createHash("sha256").update(seed).digest("hex").slice(0, 32);
}

function gatherEngineProposals(keychain: KeychainPort): EngineProposalCard[] {
  const dir = engineProposalsDir();
  if (!existsSync(dir)) return [];
  const ids = readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -5));
  if (ids.length === 0) return [];

  const marker = readCandidateMarker();
  let token: string | undefined;

  return ids.map((id) => {
    try {
      const p = readEngineProposal(id, keychain);
      let candidateUrl: string | undefined;
      if (marker && marker.proposalId === id) {
        if (token === undefined) token = resolvePanelTokenReadOnly();
        candidateUrl = token ? `http://127.0.0.1:${marker.port}/?token=${token}` : `http://127.0.0.1:${marker.port}/`;
      }
      return {
        id: p.id,
        tampered: false,
        intent: p.intent,
        diff: p.diff,
        diffSha256: p.diffSha256,
        evidence: p.evidence,
        disposition: p.disposition ?? "open",
        candidateUrl,
      };
    } catch (err) {
      if (err instanceof EngineProposalTamperedError) {
        return { id, tampered: true };
      }
      throw err;
    }
  });
}

export async function gatherPanelData(
  dataRoot: string,
  now: string,
  realm: Realm = "business",
  keychain: KeychainPort = new MacKeychain(),
): Promise<PanelData> {
  const cfg = loadControlConfig();
  const day = dayKey(now);
  const spend = loadDailySpend(day);

  const coverage = await computeCoverage(now);

  const proposals = listProposals(dataRoot).map((id) => {
    const p = readProposal(dataRoot, id);
    return { id: p.id, intent: p.intent, disposition: p.disposition ?? "(unknown)" };
  });

  return {
    killswitch: { paused: isPaused(), reason: pauseReason() },
    budget: { day, calls: spend.calls, callCap: cfg.budget.dailyCallCap, tokens: spend.tokens, tokenCap: cfg.budget.dailyTokenCap, costUSD: spend.costUSD, costCap: cfg.budget.dailyCostCapUSD },
    web: { enabled: cfg.webEnabled, hosts: loadWebAllowlist().allow },
    coverage,
    proposals,
    ledger: readLedger().slice(-50),
    anticipation: buildBrief(dataRoot, realm, now),
    dial: readDial(dataRoot),
    engineProposals: gatherEngineProposals(keychain),
  };
}
