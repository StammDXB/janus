import type { LLMPort } from "../model/port.js";
import type { MemoryType, Provenance } from "./record.js";
import type { Realm } from "../realm.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface ScoreInput {
  body: string;
  mtype: MemoryType;
  provenance: Provenance;
  realm: Realm;
}

export interface Scorer {
  score(i: ScoreInput): Promise<number>;
}

// ── StubScorer ─────────────────────────────────────────────────────────────

export class StubScorer implements Scorer {
  constructor(private readonly fixedValue: number) {}

  score(_i: ScoreInput): Promise<number> {
    return Promise.resolve(this.fixedValue);
  }
}

// ── LlmScorer ──────────────────────────────────────────────────────────────

const FALLBACK = 3;
const MIN_SCORE = 1;
const MAX_SCORE = 10;

export function clampScore(n: number): number {
  return Math.min(MAX_SCORE, Math.max(MIN_SCORE, n));
}

function parseSingleInteger(text: string): number | null {
  const anchored = text.match(/^\s*(\d{1,2})\b/);
  if (!anchored) return null;
  if ((text.match(/\d+/g) ?? []).length > 1) return null; // multi-integer → FALLBACK
  return parseInt(anchored[1], 10);
}

function buildPrompt(i: ScoreInput): string {
  return [
    "Rate how durably important the following fact is to remember, on a scale of 1 to 10.",
    "1 = trivial or ephemeral. 10 = critical long-term knowledge.",
    "Reply with a single integer and nothing else.",
    "",
    `Fact: ${i.body}`,
    `Type: ${i.mtype} | Source: ${i.provenance} | Realm: ${i.realm}`,
  ].join("\n");
}

export class LlmScorer implements Scorer {
  constructor(private readonly llm: LLMPort) {}

  async score(i: ScoreInput): Promise<number> {
    const result = await this.llm.complete({
      system: "You are an importance-rating assistant. Reply with a single integer 1-10 only.",
      messages: [{ role: "user", content: buildPrompt(i) }],
      task: "score",
    });

    const parsed = parseSingleInteger(result.text);
    if (parsed === null) return FALLBACK;
    return clampScore(parsed);
  }
}
