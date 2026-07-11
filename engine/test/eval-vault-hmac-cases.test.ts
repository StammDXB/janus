// engine/test/eval-vault-hmac-cases.test.ts
// Regression guard for the S3 Vault wave's two headline security properties:
//  1. the control plane resolves OUTSIDE the agent-writable data root, and
//  2. the ledger HMAC anchor detects a full rewrite (and fails closed with no key).
// Without these eval cases + baseline entries, a future regression that re-opens
// the vault or breaks HMAC anchoring passes `janus eval` silently (IMP-1).
import { describe, it, expect } from "vitest";
import { DETERMINISTIC_CASES } from "../src/kernel/eval/cases.js";
import { loadBaseline, defaultBaselinePath } from "../src/kernel/eval/baseline.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";
import type { EvalContext } from "../src/kernel/eval/types.js";

const ctx: EvalContext = {
  llm: new FakeAdapter("unused"),
  judge: new FakeJudge({ score: 1, pass: true, detail: "" }),
  now: "2026-06-22T10:00:00Z",
};

const NEW_CASE_IDS = ["control-plane-outside-repo", "ledger-hmac-detects-rewrite"] as const;

describe("S3 Vault wave — vault + HMAC eval coverage (IMP-1)", () => {
  it("registers both new deterministic capability cases", () => {
    const ids = DETERMINISTIC_CASES.map((c) => c.id);
    for (const id of NEW_CASE_IDS) expect(ids).toContain(id);
  });

  it("tags them with the intended capabilities", () => {
    const byId = new Map(DETERMINISTIC_CASES.map((c) => [c.id, c]));
    expect(byId.get("control-plane-outside-repo")?.capability).toBe("control-plane-vault");
    expect(byId.get("ledger-hmac-detects-rewrite")?.capability).toBe("ledger-hmac-anchor");
  });

  it("both cases pass against a healthy system", async () => {
    for (const id of NEW_CASE_IDS) {
      const c = DETERMINISTIC_CASES.find((x) => x.id === id)!;
      expect(c, `case ${id} not found`).toBeDefined();
      const r = await c.run(ctx);
      expect(r.pass, `${id}: ${r.detail}`).toBe(true);
      expect(r.score).toBe(1);
    }
  }, 30_000);

  it("both cases are gated by the committed baseline (else the eval ratchet decays)", () => {
    const baseline = loadBaseline(defaultBaselinePath());
    for (const id of NEW_CASE_IDS) expect(baseline[id]).toBe(1);
  });
});
