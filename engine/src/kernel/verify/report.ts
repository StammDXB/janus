// engine/src/kernel/verify/report.ts
// S7 T7 — renders a `janus verify` run's results into a PASS/FAIL table and
// computes the overall exit code. Pure formatting: takes already-computed
// results, never runs anything.
import type { VerifyTier } from "./plan.js";

export type VerifyOutcome = "PASS" | "FAIL" | "SKIPPED";

export interface VerifyResult {
  id: string;
  tier: VerifyTier;
  result: VerifyOutcome;
  metric?: string;
  // Advisory results (visual audit) are reported but never counted toward
  // the pass/fail verdict or the exit code.
  advisory?: boolean;
}

// Panel tokens are sha256 hex TRUNCATED TO 32 chars — see
// kernel/panel/server-core.ts generatePanelToken (`.digest("hex").slice(0,32)`)
// — and are sometimes echoed inside a resolved panel URL as `?token=<hex>`.
// The bound is 32..64 (NOT exactly 64): the earlier `{64}` never matched the
// real 32-char token, so the scrubber was a silent no-op against the only
// credential it exists to catch. 32 is the floor a real token can be; 64 caps
// it at a full sha256 in case the truncation is ever lengthened. Scrub both
// shapes so a verify report can never leak a live credential into a log, a
// committed artifact, or a terminal a screen-share captures.
const HEX_TOKEN = /\b[0-9a-f]{32,64}\b/gi;
const TOKEN_QUERY_PARAM = /token=[0-9a-f]{32,64}/gi;

export function scrubToken(text: string): string {
  return text.replace(TOKEN_QUERY_PARAM, "token=<redacted>").replace(HEX_TOKEN, "<redacted>");
}

function padId(id: string, width: number): string {
  return id.length >= width ? id : id + " ".repeat(width - id.length);
}

function padResult(result: VerifyOutcome): string {
  return result.length >= 7 ? result : result + " ".repeat(7 - result.length);
}

// Non-advisory checks only — the ones that gate the verdict/exit code.
function gatingResults(results: VerifyResult[]): VerifyResult[] {
  return results.filter((r) => !r.advisory);
}

export function verifyPassed(results: VerifyResult[]): boolean {
  return gatingResults(results).every((r) => r.result !== "FAIL");
}

export function verifyExitCode(results: VerifyResult[]): number {
  return verifyPassed(results) ? 0 : 1;
}

export function renderVerifyReport(results: VerifyResult[]): string {
  const idWidth = Math.max(2, ...results.map((r) => r.id.length));
  const header = `${padId("id", idWidth)}  tier  result   metric`;
  const rows = results.map((r) => {
    const metric = r.metric ? scrubToken(r.metric) : "";
    const advisoryMark = r.advisory ? " (advisory)" : "";
    return `${padId(r.id, idWidth)}  ${r.tier}     ${padResult(r.result)}  ${metric}${advisoryMark}`;
  });
  const verdict = verifyPassed(results) ? "PASS" : "FAIL";
  // Name the SKIPPED count in the headline: "PASS" over a table with 8 unrun
  // safety drills is honest per-row but misleading at a glance. A skimmer must
  // see that a green verdict left checks unrun.
  const skipped = results.filter((r) => r.result === "SKIPPED").length;
  const verdictLine = skipped > 0 ? `VERDICT: ${verdict} (${skipped} SKIPPED)` : `VERDICT: ${verdict}`;
  const report = ["janus verify", header, ...rows, "", verdictLine].join("\n");
  // Belt-and-suspenders: scrub the fully-assembled report too, in case a
  // token ever ends up in an id or description rather than metric.
  return scrubToken(report);
}
