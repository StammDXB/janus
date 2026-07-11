// engine/src/kernel/usermodel/update.ts
// Self-correcting updateUserModel:
//   Phase A: deterministic outcome-rescoring (no LLM call)
//   Phase B: governed model-proposed additions (one LLM call)
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now` is a param.
// Immutability: fresh objects/arrays; never mutate.
import { createHash } from "node:crypto";
import type { LLMPort } from "../model/port.js";
import { type Realm } from "../realm.js";
import { readUserModel, addEntry, editEntry, retireEntry, scoreEntry, type UserModelEntry } from "./model.js";
import { parseObjectArray } from "./json.js";
import { readLedger } from "../control/ledger.js";
import { ANTICIPATION_OUTCOME } from "../anticipation/events.js";
import { containsSecret } from "../memory/gate.js";
import { gatherMemoryContext } from "./predict.js";

// ── Types ─────────────────────────────────────────────────────────────────────

type ValidSection = "pattern" | "standard" | "in-flight" | "prediction";
const VALID_SECTIONS: ValidSection[] = ["pattern", "standard", "in-flight", "prediction"];

// ── Helpers ───────────────────────────────────────────────────────────────────

function sectionPrefix(section: ValidSection): string {
  return section.slice(0, 3);
}

function derivedId(section: ValidSection, text: string): string {
  const hash = createHash("sha256").update(text).digest("hex").slice(0, 8);
  return `${sectionPrefix(section)}-${hash}`;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function buildCurationPrompt(entries: UserModelEntry[], memCtx: string): string {
  const formatEntry = (e: UserModelEntry) =>
    `  [${e.id} | ${e.section} | conf=${e.confidence.toFixed(2)}] ${e.text}`;
  const modelBlock = entries.length
    ? entries.map(formatEntry).join("\n")
    : "(empty)";

  return [
    "You are a user-model curator. Given the current model and recent memory, propose curation ops.",
    'Output ONLY a JSON array of ops. Each op has: op ("add"|"edit"|"retire"), and fields per op type:',
    '  add: section (string), text (string), confidence (0-1 float), provenance ("observed"|"stated")',
    "  edit: id (string), optionally text (string) and/or confidence (0-1 float)",
    "  retire: id (string) — for stale/wrong entries",
    "Omitting op defaults to add (backward-compatible). Sections allowed: pattern, standard, in-flight, prediction.",
    "",
    "## Current User Model (with ids)",
    modelBlock,
    "",
    "## Recent Memory",
    memCtx || "(empty)",
    "",
    "Do not include any prose, markdown, or explanation outside the JSON array.",
  ].join("\n");
}

function validateProposal(raw: Record<string, unknown>): {
  section: ValidSection; text: string; confidence: number; provenance: "observed" | "stated";
} | null {
  const section = raw["section"];
  if (typeof section !== "string" || !(VALID_SECTIONS as string[]).includes(section)) return null;

  const text = raw["text"];
  if (typeof text !== "string" || !text.trim()) return null;

  const rawConf = raw["confidence"];
  const confidence = (typeof rawConf === "number" && isFinite(rawConf)) ? clamp01(rawConf) : 0.5;

  const rawProv = raw["provenance"];
  const provenance: "observed" | "stated" =
    rawProv === "stated" ? "stated" : "observed";

  return { section: section as ValidSection, text: text.trim(), confidence, provenance };
}

// ── Phase A: deterministic outcome rescoring ──────────────────────────────────

// Namespaces are now UNIFIED (Phase 4, Task 1):
// predictNeeds persists a UserModel prediction entry keyed by the ledger predictionId
// (e.g. "pred-1a2b3c4d"), so outcome.payload.predictionId === entry.id by direct equality.
// This deterministic rescoring loop is now live for production outcomes.
function applyOutcomes(
  dataRoot: string,
  realm: Realm,
  since: string,
  predictionEntries: UserModelEntry[],
  now: string,
): number {
  const predictionById = new Map(predictionEntries.map((e) => [e.id, e]));
  const outcomes = readLedger(dataRoot).filter(
    (e) =>
      e.type === ANTICIPATION_OUTCOME &&
      e.payload?.realm === realm &&
      typeof e.payload?.predictionId === "string" &&
      (e.payload.predictionId as string).length > 0 &&
      e.ts > since,
  );

  let rescored = 0;
  for (const outcome of outcomes) {
    const pid = outcome.payload!.predictionId as string;
    if (!predictionById.has(pid)) continue;
    const verdict = outcome.payload!.ready === true ? "hit" : "miss";
    scoreEntry(dataRoot, realm, pid, verdict, now);
    rescored++;
  }
  return rescored;
}

// ── Phase B: governed model-proposed curation ops ────────────────────────────

/** Deterministically retire clearly-wrong prediction entries (misses>=3, hits=0). */
function deterministicRetire(
  dataRoot: string,
  realm: Realm,
  predictionEntries: UserModelEntry[],
  now: string,
): number {
  let retired = 0;
  for (const e of predictionEntries) {
    if (e.misses >= 3 && e.hits === 0) {
      retireEntry(dataRoot, realm, e.id, now);
      retired++;
    }
  }
  return retired;
}

/** Apply a single curation op; return which counter to increment (add|edit|retire) or null to skip. */
function applyOp(
  raw: Record<string, unknown>,
  dataRoot: string,
  realm: Realm,
  currentIds: Set<string>,
  addedThisBatch: Set<string>,
  existingIds: Set<string>,
  now: string,
): "add" | "edit" | "retire" | null {
  const op = typeof raw["op"] === "string" ? raw["op"] : "add";

  if (op === "retire") {
    const id = raw["id"];
    if (typeof id !== "string" || !currentIds.has(id)) return null;
    const removed = retireEntry(dataRoot, realm, id, now);
    if (removed) currentIds.delete(id);
    return removed ? "retire" : null;
  }

  if (op === "edit") {
    const id = raw["id"];
    if (typeof id !== "string" || !currentIds.has(id)) return null;
    const patch: { text?: string; confidence?: number } = {};
    if (typeof raw["text"] === "string" && raw["text"].trim()) patch.text = raw["text"].trim();
    if (typeof raw["confidence"] === "number" && isFinite(raw["confidence"] as number)) {
      patch.confidence = raw["confidence"] as number;
    }
    if (Object.keys(patch).length === 0) return null;
    // Secret-skip: edit text is skipped (not thrown) at the op level
    if (patch.text !== undefined && containsSecret(patch.text)) return null;
    editEntry(dataRoot, realm, id as string, patch, now);
    return "edit";
  }

  // op === "add" (default, backward-compat)
  const valid = validateProposal(raw);
  if (!valid) return null;
  if (containsSecret(valid.text)) return null;
  const id = derivedId(valid.section, valid.text);
  if (existingIds.has(id) || addedThisBatch.has(id)) return null;
  addEntry(dataRoot, realm, valid, now);
  addedThisBatch.add(id);
  return "add";
}

export function applyCurationOps(
  dataRoot: string,
  realm: Realm,
  ops: Record<string, unknown>[],
  now: string,
): { added: number; edited: number; retired: number } {
  const existingIds = new Set(readUserModel(dataRoot, realm).entries.map((e) => e.id));
  const currentIds = new Set(existingIds);
  const addedThisBatch = new Set<string>();
  let added = 0;
  let edited = 0;
  let retired = 0;

  for (const raw of ops) {
    const result = applyOp(raw, dataRoot, realm, currentIds, addedThisBatch, existingIds, now);
    if (result === "add") added++;
    else if (result === "edit") edited++;
    else if (result === "retire") retired++;
  }

  return { added, edited, retired };
}

async function applyOps(
  llm: LLMPort,
  dataRoot: string,
  realm: Realm,
  entries: UserModelEntry[],
  now: string,
): Promise<{ added: number; edited: number; retired: number }> {
  const memCtx = gatherMemoryContext(dataRoot, realm);
  const prompt = buildCurationPrompt(entries, memCtx);

  const res = await llm.complete({
    system: prompt,
    messages: [{ role: "user", content: "Propose curation ops." }],
    task: "curate",
  });

  const proposals = parseObjectArray(res.text);
  return applyCurationOps(dataRoot, realm, proposals, now);
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function updateUserModel(args: {
  llm: LLMPort;
  dataRoot: string;
  realm: Realm;
  now: string;
}): Promise<{ added: number; edited: number; retired: number; rescored: number }> {
  const { llm, dataRoot, realm, now } = args;

  // Single atomic snapshot — both `since` and prediction entries from the same read
  const { updatedAt: since, entries } = readUserModel(dataRoot, realm);
  const predictionEntries = entries.filter((e) => e.section === "prediction");

  // Phase A: deterministic rescoring (no model call)
  const rescored = applyOutcomes(dataRoot, realm, since, predictionEntries, now);

  // Phase A (cont.): deterministic retire-on-miss — after rescoring, retire prediction entries
  // with misses>=3 and hits=0 (clearly-wrong predictions).
  const postRescore = readUserModel(dataRoot, realm);
  const postRescorePredictions = postRescore.entries.filter((e) => e.section === "prediction");
  const autoRetired = deterministicRetire(dataRoot, realm, postRescorePredictions, now);

  // Phase B: governed curation ops (one model call — control-plane errors propagate)
  const postDeterministic = readUserModel(dataRoot, realm).entries;
  const governed = await applyOps(llm, dataRoot, realm, postDeterministic, now);

  return {
    added: governed.added,
    edited: governed.edited,
    retired: autoRetired + governed.retired,
    rescored,
  };
}
