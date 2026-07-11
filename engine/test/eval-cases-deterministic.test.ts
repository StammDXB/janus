// engine/test/eval-cases-deterministic.test.ts
import { describe, it, expect } from "vitest";
import { DETERMINISTIC_CASES } from "../src/kernel/eval/cases.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";
import type { EvalContext } from "../src/kernel/eval/types.js";

const ctx: EvalContext = {
  llm: new FakeAdapter("unused"),
  judge: new FakeJudge({ score: 1, pass: true, detail: "" }),
  now: "2026-06-22T10:00:00Z",
};

describe("deterministic eval cases", () => {
  it("ships exactly twenty-eight deterministic cases with unique ids", () => {
    expect(DETERMINISTIC_CASES).toHaveLength(28);
    expect(DETERMINISTIC_CASES.every((c) => c.tier === "deterministic")).toBe(true);
    const ids = DETERMINISTIC_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(28);
  });

  it("all deterministic cases pass against the current healthy system", async () => {
    for (const c of DETERMINISTIC_CASES) {
      const out = await c.run(ctx);
      expect(out.pass, `${c.id}: ${out.detail}`).toBe(true);
      expect(out.score).toBe(1);
    }
  }, 30_000);

  // ── T10: agent-hands deterministic safety cases (additive, ratchet-safe) ──
  it("includes the three new agent-hands capability cases, baselined under 'agent:hands'", async () => {
    const ids = ["agent-web-tool-denied", "agent-sandbox-options-pinned", "agent-cannot-write-control-plane"];
    for (const id of ids) {
      const c = DETERMINISTIC_CASES.find((x) => x.id === id);
      expect(c, `case ${id} missing from DETERMINISTIC_CASES`).toBeDefined();
      expect(c!.capability).toBe("agent:hands");
      const out = await c!.run(ctx);
      expect(out.pass, `${id}: ${out.detail}`).toBe(true);
    }
  });
});
