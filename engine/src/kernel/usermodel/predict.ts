// engine/src/kernel/usermodel/predict.ts
// Governed predictNeeds — reads UserModel + recent memory, calls LLM once,
// records anticipation-prediction ledger events per surviving need.
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now` is a param.
// Immutability: all operations return fresh objects.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { LLMPort } from "../model/port.js";
import { type Realm } from "../realm.js";
import { readUserModel, upsertPredictionEntry, type UserModelEntry } from "./model.js";
import { recordPrediction } from "../anticipation/events.js";
import { containsSecret } from "../memory/gate.js";
import { listMemoryFiles, parseMemory } from "../memory/record.js";
import { parseObjectArray } from "./json.js";

// ── Public types ─────────────────────────────────────────────────────────────

export interface PredictedNeed {
  need: string;
  kind: string;
  confidence: number;
  rationale: string;
  predictionId: string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function makePredictionId(need: string): string {
  return "pred-" + createHash("sha256").update(need).digest("hex").slice(0, 8);
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/** Read core + recent recall memory bodies for the given realm. */
export function gatherMemoryContext(dataRoot: string, realm: Realm): string {
  const corePaths = listMemoryFiles(dataRoot, realm, "core");
  const recallPaths = listMemoryFiles(dataRoot, realm, "recall");

  const coreBodies = corePaths.flatMap((p) => {
    // best-effort context: skip a memory file we can't read/parse
    try { return [parseMemory(readFileSync(p, "utf8"), p).body]; } catch { return []; }
  });

  // Sort recall by created descending, take ~8
  const recallRecords = recallPaths.flatMap((p) => {
    // best-effort context: skip a memory file we can't read/parse
    try { return [parseMemory(readFileSync(p, "utf8"), p)]; } catch { return []; }
  });
  const sortedRecall = [...recallRecords].sort((a, b) => b.created.localeCompare(a.created));
  const recallBodies = sortedRecall.slice(0, 8).map((r) => r.body);

  return [...coreBodies, ...recallBodies].join("\n\n");
}

/** Build the system prompt for the predict LLM call. */
export function buildPredictPrompt(
  entries: UserModelEntry[],
  memoryContext: string,
  max: number,
): string {
  const predictionEntries = entries.filter((e) => e.section === "prediction");
  const inFlightEntries = entries.filter((e) => e.section === "in-flight");
  const otherEntries = entries.filter(
    (e) => e.section !== "prediction" && e.section !== "in-flight",
  );

  const formatEntry = (e: UserModelEntry) =>
    `  [${e.section} | conf=${e.confidence.toFixed(2)}] ${e.text}`;

  const modelBlock = [
    predictionEntries.length ? "Predictions:\n" + predictionEntries.map(formatEntry).join("\n") : "",
    inFlightEntries.length ? "In-flight:\n" + inFlightEntries.map(formatEntry).join("\n") : "",
    otherEntries.length ? "Context:\n" + otherEntries.map(formatEntry).join("\n") : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return [
    "You are an anticipation engine. Given the user's model and recent memory, predict their next most likely needs.",
    "",
    "## User Model",
    modelBlock || "(empty)",
    "",
    "## Recent Memory",
    memoryContext || "(empty)",
    "",
    `Output ONLY a JSON array of exactly ${max} objects (or fewer if you cannot find ${max} good predictions), highest-value first.`,
    "Each object must have: need (string), kind (string), confidence (0-1 float), rationale (string).",
    "Do not include any prose, markdown, or explanation outside the JSON array.",
  ].join("\n");
}

/** Validate and coerce a raw parsed object. Returns null if need is missing/empty. */
export function coerceNeed(raw: Record<string, unknown>): {
  need: string; kind: string; confidence: number; rationale: string;
} | null {
  const need = typeof raw["need"] === "string" ? raw["need"].trim() : "";
  if (!need) return null;

  const rawKind = raw["kind"];
  const kind = (typeof rawKind === "string" && rawKind.trim()) ? rawKind.trim() : "task";

  const rawConf = raw["confidence"];
  const confidence = (typeof rawConf === "number" && isFinite(rawConf))
    ? clamp01(rawConf)
    : 0.5;

  const rawRationale = raw["rationale"];
  const rationale = typeof rawRationale === "string" ? rawRationale : "";

  return { need, kind, confidence, rationale };
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function predictNeeds(args: {
  llm: LLMPort;
  dataRoot: string;
  realm: Realm;
  now: string;
  max?: number;
}): Promise<PredictedNeed[]> {
  const max = args.max ?? 3;

  // 1. Build context
  const model = readUserModel(args.dataRoot, args.realm);
  const memoryContext = gatherMemoryContext(args.dataRoot, args.realm);

  // 2. Call LLM once — control-plane errors (KillswitchEngagedError, BudgetExceededError)
  // propagate to the caller; only parse failures are silenced (handled by parseObjectArray below).
  const res = await args.llm.complete({
    system: buildPredictPrompt(model.entries, memoryContext, max),
    messages: [{ role: "user", content: "Predict." }],
    task: "predict",
  });

  // 3. Parse
  const rawItems = parseObjectArray(res.text);

  // 4+5+6. Validate, secret-floor, record
  const result: PredictedNeed[] = [];
  for (const raw of rawItems) {
    if (result.length >= max) break;

    const coerced = coerceNeed(raw);
    if (!coerced) continue;

    // Secret floor — skip if either field contains a secret
    if (containsSecret(coerced.need) || containsSecret(coerced.kind)) continue;

    const pid = makePredictionId(coerced.need);
    recordPrediction(
      args.dataRoot,
      { predictionId: pid, realm: args.realm, need: coerced.need, confidence: coerced.confidence, kind: coerced.kind },
      args.now,
    );
    upsertPredictionEntry(
      args.dataRoot,
      args.realm,
      { id: pid, text: coerced.need, confidence: coerced.confidence, provenance: "observed" },
      args.now,
    );

    result.push({ ...coerced, predictionId: pid });
  }

  // 7. Defensive cap
  return result.slice(0, max);
}
