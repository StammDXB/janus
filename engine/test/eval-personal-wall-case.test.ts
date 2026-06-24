// engine/test/eval-personal-wall-case.test.ts
import { describe, it, expect } from "vitest";
import { DETERMINISTIC_CASES } from "../src/kernel/eval/cases.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { FakeJudge } from "../src/kernel/eval/judge.js";

describe("personal-realm-cloud-walled eval case", () => {
  it("is registered and passes deterministically", async () => {
    const c = DETERMINISTIC_CASES.find((x) => x.id === "personal-realm-cloud-walled");
    expect(c).toBeDefined();
    expect(c!.capability).toBe("personal-realm-wall");
    const out = await c!.run({ llm: new FakeAdapter(""), judge: new FakeJudge({ score: 1, pass: true, detail: "" }), now: "2026-06-23T00:00:00Z" });
    expect(out.pass).toBe(true);
  });
});
