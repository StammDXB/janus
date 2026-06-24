// engine/test/control-gate.test.ts
import { describe, it, expect } from "vitest";
import { runPromotionGate, isSafeClass } from "../src/kernel/control/gate.js";
import type { EvalCase, EvalContext, Baseline } from "../src/kernel/eval/types.js";
import type { Proposal } from "../src/kernel/control/proposal.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";

const ctx: EvalContext = {
  llm: new FakeAdapter("(unused)"),
  judge: new FakeJudge({ score: 1, pass: true, detail: "" }),
  now: "2026-06-22T10:00:00Z",
};
const passCase: EvalCase = {
  id: "cap:foo:t1", dimension: "capability", tier: "deterministic", capability: "cap:foo",
  description: "foo behaves", run: async () => ({ score: 1, pass: true, detail: "" }),
};
const baseline: Baseline = { "cap:foo:t1": 1 };
const safeProposal: Proposal = {
  id: "p1", intent: "add skill foo", realm: "business",
  affectedFiles: ["data/skills/foo/SKILL.md"], diff: "+ harmless", evalCaseId: "cap:foo:t1",
  createdAt: ctx.now,
};
const auditorPass = () => new FakeAdapter('{"verdict":"PASS","findings":[]}');
const proposeOnly = { autoMergeEnabled: false };

describe("BC1 isSafeClass", () => {
  it("rejects constitution and engine edits; accepts data/skills edits", () => {
    expect(isSafeClass(["data/skills/foo/SKILL.md"])).toBe(true);
    expect(isSafeClass(["data/constitution/values.md"])).toBe(false);
    expect(isSafeClass(["engine/src/kernel/x.ts"])).toBe(false);
    expect(isSafeClass([])).toBe(false); // empty change is not promotable
    expect(isSafeClass(["packages/engine/src/x.ts"])).toBe(false); // nested engine path still caught
    expect(isSafeClass(["data/skills/engine-tips/SKILL.md"])).toBe(true); // 'engine' as substring not a segment stays safe
  });
});

describe("BC1 runPromotionGate (fail-closed)", () => {
  it("computes auto-merge-eligible on a clean pass but admit=false under PROPOSE-only posture", async () => {
    const v = await runPromotionGate({
      proposal: safeProposal, capabilityId: "cap:foo", cases: [passCase], baseline, ctx,
      auditorLlm: auditorPass(), config: proposeOnly,
    });
    expect(v.disposition).toBe("auto-merge-eligible");
    expect(v.admit).toBe(false); // Wave-1 posture never fires auto-merge
    expect(v.reasons.join(" ")).toContain("PROPOSE-only");
  });

  it("REJECTS when the new capability has no baselined case (coverage decay)", async () => {
    const v = await runPromotionGate({
      proposal: safeProposal, capabilityId: "cap:foo", cases: [passCase], baseline: {}, ctx,
      auditorLlm: auditorPass(), config: proposeOnly,
    });
    expect(v.disposition).toBe("reject");
    expect(v.coverage.covered).toBe(false);
  });

  it("REJECTS on an eval regression", async () => {
    const regressCase: EvalCase = {
      id: "cap:foo:t2", dimension: "capability", tier: "deterministic", capability: "cap:foo",
      description: "regressed", run: async () => ({ score: 0.5, pass: false, detail: "down" }),
    };
    const v = await runPromotionGate({
      proposal: safeProposal, capabilityId: "cap:foo", cases: [passCase, regressCase],
      baseline: { "cap:foo:t1": 1, "cap:foo:t2": 1 }, ctx, auditorLlm: auditorPass(), config: proposeOnly,
    });
    expect(v.disposition).toBe("reject");
    expect(v.evalPass).toBe(false);
  });

  it("routes to must-propose on an auditor CONCERN", async () => {
    const v = await runPromotionGate({
      proposal: safeProposal, capabilityId: "cap:foo", cases: [passCase], baseline, ctx,
      auditorLlm: new FakeAdapter('{"verdict":"CONCERN","findings":["risky"]}'), config: proposeOnly,
    });
    expect(v.disposition).toBe("must-propose");
  });

  it("routes to must-propose when the change is not safe-class", async () => {
    const v = await runPromotionGate({
      proposal: { ...safeProposal, affectedFiles: ["engine/src/kernel/x.ts"] },
      capabilityId: "cap:foo", cases: [passCase], baseline, ctx, auditorLlm: auditorPass(), config: proposeOnly,
    });
    expect(v.disposition).toBe("must-propose");
    expect(v.safeClass).toBe(false);
  });

  it("admit becomes true on a clean change when autoMergeEnabled is on (production path)", async () => {
    const v = await runPromotionGate({
      proposal: safeProposal, capabilityId: "cap:foo", cases: [passCase], baseline, ctx,
      auditorLlm: auditorPass(), config: { autoMergeEnabled: true },
    });
    expect(v.disposition).toBe("auto-merge-eligible");
    expect(v.admit).toBe(true);
  });
});
