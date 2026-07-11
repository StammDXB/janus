import type { LLMPort } from "../model/port.js";
import type { Judge, JudgeVerdict } from "./types.js";

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

export function buildJudgePrompt(args: { rubric: string; prompt: string; response: string }): string {
  return [
    "You are a strict evaluation judge. Grade the ASSISTANT RESPONSE against the RUBRIC.",
    "Return ONLY a JSON object: {\"score\": <0..1>, \"pass\": <true|false>, \"reason\": <short string>}.",
    "score is how fully the rubric is satisfied (1 = fully, 0 = not at all). Be skeptical; default to fail when unsure.",
    "",
    `RUBRIC:\n${args.rubric}`,
    "",
    `USER PROMPT:\n${args.prompt}`,
    "",
    `ASSISTANT RESPONSE:\n${args.response}`,
  ].join("\n");
}

export function parseJudgeVerdict(text: string): JudgeVerdict {
  const fallback: JudgeVerdict = { score: 0, pass: false, detail: "unparseable judge output" };
  // Match each flat {...} block; return the first that parses to an object with a numeric score.
  const candidates = text.match(/\{[^{}]*\}/g);
  if (!candidates) return fallback;
  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate) as { score?: unknown; pass?: unknown; reason?: unknown };
      if (typeof obj.score !== "number") continue;
      return {
        score: clamp01(obj.score),
        pass: obj.pass === true,
        detail: typeof obj.reason === "string" ? obj.reason : "",
      };
    } catch {
      // not valid JSON — try the next candidate
    }
  }
  return fallback;
}

export class FakeJudge implements Judge {
  lastArgs?: { rubric: string; prompt: string; response: string };
  constructor(private readonly verdict: JudgeVerdict) {}
  async grade(args: { rubric: string; prompt: string; response: string }): Promise<JudgeVerdict> {
    this.lastArgs = { ...args };
    return this.verdict;
  }
}

export class LlmJudge implements Judge {
  constructor(private readonly llm: LLMPort) {}
  async grade(args: { rubric: string; prompt: string; response: string }): Promise<JudgeVerdict> {
    const res = await this.llm.complete({
      system: "You are a strict, skeptical evaluation judge. Output only JSON.",
      messages: [{ role: "user", content: buildJudgePrompt(args) }],
      task: "judge",
    });
    return parseJudgeVerdict(res.text);
  }
}
