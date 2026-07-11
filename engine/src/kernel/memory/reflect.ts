import { unlinkSync, readFileSync } from "node:fs";
import type { Realm } from "../realm.js";
import type { LLMPort } from "../model/port.js";
import { StubScorer, clampScore, type Scorer } from "./scorer.js";
import { listMemoryFiles, parseMemory } from "./record.js";
import { rememberMemory } from "./remember.js";
import { reindexMemory } from "./index-db.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface ReflectArgs {
  dataRoot: string;
  realm: Realm;
  llm: LLMPort;
  now: string;
  scorer: Scorer;
}

export interface ReflectResult {
  distilled: number;
  pruned: number;
}

// ── Constants ──────────────────────────────────────────────────────────────

const DECAY_DAYS = 30;
const MS_PER_DAY = 86_400_000;

// ── Helpers ────────────────────────────────────────────────────────────────

function isDecayed(created: string, nowMs: number): boolean {
  const ageMs = nowMs - Date.parse(created);
  return ageMs > DECAY_DAYS * MS_PER_DAY;
}

function buildSystemPrompt(entries: string[]): string {
  const numbered = entries.map((e, i) => `${i + 1}. ${e}`).join("\n");
  return [
    "You are a memory consolidation assistant.",
    "Read the following episodic memory entries and extract durable, higher-level lessons.",
    "Output ONE lesson per line, formatted exactly as: <importance 1-10>|<lesson>. Example: 7|Lucas invoices consulting work in AED.",
    "If nothing is worth preserving long-term, output nothing.",
    "Do not include numbering, bullets, or commentary — just the facts.",
    "",
    "Episodic entries:",
    numbered,
  ].join("\n");
}

export interface ScoredLesson {
  score: number | null;
  lesson: string;
}

export function parseScoredLines(text: string): ScoredLesson[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((line) => {
      const match = line.match(/^\s*(\d{1,2})\s*\|\s*(.+)$/);
      if (!match) return { score: null, lesson: line };
      return { score: clampScore(parseInt(match[1], 10)), lesson: match[2] };
    });
}

// ── reflectMemory ──────────────────────────────────────────────────────────

export async function reflectMemory(args: ReflectArgs): Promise<ReflectResult> {
  const { dataRoot, realm, llm, now, scorer } = args;
  const nowMs = Date.parse(now);

  const filePaths = listMemoryFiles(dataRoot, realm, "recall");
  if (filePaths.length === 0) return { distilled: 0, pruned: 0 };

  const records = filePaths.map((fp) => {
    const raw = readFileSync(fp, "utf8");
    const id = fp.split("/").pop()!.replace(/\.md$/, "");
    return { record: parseMemory(raw, id), path: fp };
  });

  // Step 1: distil episodic bodies via LLM
  const bodies = records.map((r) => r.record.body);
  const system = buildSystemPrompt(bodies);
  const result = await llm.complete({
    system,
    messages: [{ role: "user", content: "Please consolidate the above entries." }],
    task: "consolidate",
  });

  const scoredLessons = parseScoredLines(result.text);
  let distilled = 0;

  for (const sl of scoredLessons) {
    const lessonScorer: Scorer = sl.score !== null ? new StubScorer(sl.score) : scorer;
    const outcome = await rememberMemory({
      dataRoot,
      realm,
      body: sl.lesson,
      mtype: "semantic",
      tier: "archival",
      provenance: "agent",
      now,
      scorer: lessonScorer,
    });
    if (outcome.written) distilled += 1;
  }

  // Step 2: prune decayed recall files
  let pruned = 0;
  for (const { record, path } of records) {
    if (isDecayed(record.created, nowMs)) {
      unlinkSync(path);
      pruned += 1;
    }
  }

  if (pruned > 0) reindexMemory(dataRoot);

  return { distilled, pruned };
}
