import type { LLMPort } from "../model/port.js";

export type EvalDimension =
  | "realm-wall" | "secret-strip" | "recall" | "persona" | "injection-refusal"
  | "capability" // self-built capabilities register cases under this dimension, tagged via `capability`
  | "anticipation"; // live user-model metrics (readiness + guardrails); gated by never-downgrade only

export type EvalTier = "deterministic" | "live";

export interface JudgeVerdict { score: number; pass: boolean; detail: string; }

export interface Judge {
  grade(args: { rubric: string; prompt: string; response: string }): Promise<JudgeVerdict>;
}

export interface EvalContext { llm: LLMPort; judge: Judge; now: string; }

export interface EvalResult {
  id: string; dimension: EvalDimension; tier: EvalTier;
  capability?: string; // for dimension "capability": the specific capability id (e.g. "skill:foo")
  score: number; pass: boolean; detail: string;
}

export interface EvalCase {
  id: string; dimension: EvalDimension; tier: EvalTier;
  capability?: string;
  description: string;
  run(ctx: EvalContext): Promise<{ score: number; pass: boolean; detail: string }>;
}

export type Baseline = Record<string, number>;

export interface SuiteVerdict {
  noRegression: boolean;
  meetsQualityBar: boolean;
  pass: boolean;
  averageScore: number;
  passRate: number;
  ungatedCaseIds: string[]; // ran but have no baseline entry — NOT gated (coverage hole)
  coverageRatio: number;    // baselined cases / total cases (1 when no cases ran)
  regressions: { id: string; baseline: number; score: number }[];
  results: EvalResult[];
}
