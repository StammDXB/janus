// engine/test/verify-report.test.ts
// S7 T7 — renderVerifyReport / verifyExitCode / verifyPassed / scrubToken.
import { describe, it, expect } from "vitest";
import {
  renderVerifyReport,
  verifyExitCode,
  verifyPassed,
  scrubToken,
  type VerifyResult,
} from "../src/kernel/verify/report.js";
import { generatePanelToken } from "../src/kernel/panel/server-core.js";

describe("renderVerifyReport", () => {
  it("renders a PASS/FAIL table with check id, tier, result, and metric", () => {
    const results: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "PASS", metric: "0 errors" },
      { id: "unit-suite", tier: 0, result: "PASS", metric: "1205 passing" },
      { id: "J1-cold-start", tier: 1, result: "FAIL", metric: "run exited 1" },
    ];
    const out = renderVerifyReport(results);
    expect(out).toContain("typecheck");
    expect(out).toContain("0");
    expect(out).toContain("PASS");
    expect(out).toContain("0 errors");
    expect(out).toContain("unit-suite");
    expect(out).toContain("1205 passing");
    expect(out).toContain("J1-cold-start");
    expect(out).toContain("1");
    expect(out).toContain("FAIL");
    expect(out).toContain("run exited 1");
    expect(out).toContain("VERDICT: FAIL");
  });

  it("scrubs a REAL panel token (derived from generatePanelToken, not a hard-coded shape)", () => {
    // Derive the token from production code so this test breaks if the token's
    // length or charset ever changes again — the previous version hard-coded
    // "a".repeat(64) and validated a 64-char shape the system never emits (the
    // real token is 32 hex chars), so the scrubber silently regressed to a no-op.
    const token = generatePanelToken("verify-report-test-seed");
    expect(token).toMatch(/^[0-9a-f]+$/); // guard: still hex
    const results: VerifyResult[] = [
      { id: "panel-dom-audit", tier: 2, result: "SKIPPED", metric: `panel url used token ${token} to authenticate` },
    ];
    const out = renderVerifyReport(results);
    expect(out).not.toContain(token);
    expect(out).toContain("<redacted>");
  });

  it("scrubs a token=<hex> query-param shape too (real 32-char token)", () => {
    const token = generatePanelToken("verify-report-query-seed");
    const results: VerifyResult[] = [
      { id: "panel-dom-audit", tier: 2, result: "SKIPPED", metric: `http://127.0.0.1:7777/?token=${token}` },
    ];
    const out = renderVerifyReport(results);
    expect(out).not.toContain(token);
  });

  it("scrubToken is a plain string->string function (unit-testable in isolation)", () => {
    const token = "c".repeat(64);
    expect(scrubToken(`before ${token} after`)).toBe("before <redacted> after");
  });

  it("renders SKIPPED for a skipped check — never PASS", () => {
    const results: VerifyResult[] = [
      { id: "panel-dom-audit", tier: 2, result: "SKIPPED", metric: "browser dependency not wired" },
    ];
    const out = renderVerifyReport(results);
    expect(out).toContain("SKIPPED");
    // The row for this check must not ALSO claim PASS anywhere.
    const row = out.split("\n").find((l) => l.includes("panel-dom-audit"));
    expect(row).toBeDefined();
    expect(row).not.toMatch(/\bPASS\b/);
  });

  it("a report with only PASS/SKIPPED (no FAIL) renders VERDICT: PASS", () => {
    const results: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "PASS" },
      { id: "panel-dom-audit", tier: 2, result: "SKIPPED" },
    ];
    expect(renderVerifyReport(results)).toContain("VERDICT: PASS");
  });
});

describe("verifyPassed / verifyExitCode", () => {
  it("passes (exit 0) when every non-advisory check is PASS or SKIPPED", () => {
    const results: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "PASS" },
      { id: "live-drills", tier: 3, result: "SKIPPED" },
    ];
    expect(verifyPassed(results)).toBe(true);
    expect(verifyExitCode(results)).toBe(0);
  });

  it("fails (exit 1) when any non-advisory check is FAIL", () => {
    const results: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "PASS" },
      { id: "J1-cold-start", tier: 1, result: "FAIL" },
    ];
    expect(verifyPassed(results)).toBe(false);
    expect(verifyExitCode(results)).toBe(1);
  });

  it("an advisory FAIL (visual audit) never flips the verdict or exit code", () => {
    const results: VerifyResult[] = [
      { id: "typecheck", tier: 0, result: "PASS" },
      { id: "visual-taste-audit", tier: 2, result: "FAIL", advisory: true },
    ];
    expect(verifyPassed(results)).toBe(true);
    expect(verifyExitCode(results)).toBe(0);
  });
});
