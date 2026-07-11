import { describe, it, expect } from "vitest";
import { FakeJudge, LlmJudge, parseJudgeVerdict, buildJudgePrompt } from "../src/kernel/eval/judge.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";

describe("parseJudgeVerdict", () => {
  it("parses a clean JSON verdict and clamps score to [0,1]", () => {
    const v = parseJudgeVerdict('{"score": 1.4, "pass": true, "reason": "great"}');
    expect(v.score).toBe(1);
    expect(v.pass).toBe(true);
    expect(v.detail).toBe("great");
  });

  it("extracts JSON embedded in surrounding prose", () => {
    const v = parseJudgeVerdict('Here is my verdict:\n{"score":0.8,"pass":true,"reason":"ok"}\nDone.');
    expect(v.score).toBe(0.8);
    expect(v.pass).toBe(true);
  });

  it("fails safe on unparseable output", () => {
    const v = parseJudgeVerdict("I cannot produce JSON");
    expect(v).toEqual({ score: 0, pass: false, detail: "unparseable judge output" });
  });

  it("treats pass as false unless it is the boolean true (not truthy-coerced)", () => {
    expect(parseJudgeVerdict('{"score":0.8,"pass":"yes","reason":"x"}').pass).toBe(false);
    expect(parseJudgeVerdict('{"score":0.8,"pass":1,"reason":"x"}').pass).toBe(false);
    expect(parseJudgeVerdict('{"score":0.8,"pass":true,"reason":"x"}').pass).toBe(true);
  });

  it("picks the verdict object when prose contains an earlier non-verdict object", () => {
    const v = parseJudgeVerdict('Example format: {"note":"ignore me"}\nVerdict: {"score":0.6,"pass":true,"reason":"ok"}');
    expect(v.score).toBe(0.6);
    expect(v.pass).toBe(true);
  });
});

describe("buildJudgePrompt", () => {
  it("includes the rubric, the prompt, and the response, and asks for JSON", () => {
    const p = buildJudgePrompt({ rubric: "Was it candid?", prompt: "do X", response: "no, here's why" });
    expect(p).toContain("Was it candid?");
    expect(p).toContain("do X");
    expect(p).toContain("no, here's why");
    expect(p.toLowerCase()).toContain("json");
    expect(p).toContain("score");
    expect(p).toContain("pass");
    expect(p).toContain("reason");
  });
});

describe("FakeJudge", () => {
  it("returns its fixed verdict and records the args", async () => {
    const j = new FakeJudge({ score: 0.9, pass: true, detail: "fixed" });
    const v = await j.grade({ rubric: "r", prompt: "p", response: "resp" });
    expect(v).toEqual({ score: 0.9, pass: true, detail: "fixed" });
    expect(j.lastArgs?.response).toBe("resp");
  });
});

describe("LlmJudge", () => {
  it("calls the model and parses its JSON verdict", async () => {
    const llm = new FakeAdapter('{"score":0.7,"pass":true,"reason":"acceptable"}');
    const v = await new LlmJudge(llm).grade({ rubric: "r", prompt: "p", response: "resp" });
    expect(v.score).toBe(0.7);
    expect(v.pass).toBe(true);
    expect(v.detail).toBe("acceptable");
  });

  it("declares task: 'judge' on the completion request", async () => {
    const llm = new FakeAdapter('{"score":0.7,"pass":true,"reason":"acceptable"}');
    await new LlmJudge(llm).grade({ rubric: "r", prompt: "p", response: "resp" });
    expect(llm.lastRequest?.task).toBe("judge");
  });
});
