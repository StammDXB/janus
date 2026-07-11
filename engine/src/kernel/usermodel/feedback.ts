// engine/src/kernel/usermodel/feedback.ts
// Governed nuance-extraction from user feedback into the user-model.
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now` is a param.
// Immutability: never mutates arrays/objects.
import type { LLMPort } from "../model/port.js";
import { type Realm } from "../realm.js";
import { readLedger } from "../control/ledger.js";
import { ANTICIPATION_PREPARED } from "../anticipation/events.js";
import { recordManualOutcome } from "./outcome.js";
import { readUserModel, type UserModelEntry } from "./model.js";
import { parseObjectArray } from "./json.js";
import { applyCurationOps } from "./update.js";

function buildFeedbackPrompt(
  why: string,
  context: string,
  entries: UserModelEntry[],
): string {
  const formatEntry = (e: UserModelEntry) =>
    `  [${e.id} | ${e.section} | conf=${e.confidence.toFixed(2)}] ${e.text}`;
  const modelBlock = entries.length ? entries.map(formatEntry).join("\n") : "(empty)";

  return [
    `The user just gave this feedback on a deliverable: ${why}`,
    "",
    `Recent context:\n${context}`,
    "",
    "Current standard/pattern entries:",
    modelBlock,
    "",
    "Output ONLY a JSON array of curation ops [{op:'add'|'edit', section:'standard'|'pattern', id?, text, confidence}]",
    "that capture the DURABLE preference NUANCE Lucas just revealed —",
    "NOT the one-off content of this single deliverable.",
    "Sections allowed: standard, pattern only. Do NOT include retire ops or prediction/in-flight sections.",
    "Do not include any prose, markdown, or explanation outside the JSON array.",
  ].join("\n");
}

export async function learnFromFeedback(args: {
  llm: LLMPort;
  dataRoot: string;
  realm: Realm;
  up: boolean;
  why: string;
  context: string;
  now: string;
  /** When false, skip step 1 (outcome recording) and only do nuance learning.
   *  Use this when the caller has already recorded the outcome precisely.
   *  Defaults to true to preserve the chat /feedback path. */
  recordOutcome?: boolean;
}): Promise<{ outcomeRecorded: boolean; learned: number }> {
  const { llm, dataRoot, realm, up, why, context, now, recordOutcome = true } = args;

  // 1. Outcome recording — find latest anticipation-prepared event for this realm.
  // Skipped when recordOutcome=false (caller already recorded the outcome).
  let outcomeRecorded = false;
  if (recordOutcome) {
    const ledger = readLedger(dataRoot);
    const prepared = ledger
      .filter((e) => e.type === ANTICIPATION_PREPARED && e.payload?.realm === realm)
      .at(-1);

    if (prepared) {
      const verdict = up ? "accepted" : (why.trim() ? "edited" : "ignored");
      recordManualOutcome(
        dataRoot,
        realm,
        { predictionId: typeof prepared.payload?.predictionId === "string" ? prepared.payload.predictionId : undefined, ready: up, verdict },
        now,
      );
      outcomeRecorded = true;
    }
  }

  // 2. Nuance learning — only if why is non-empty
  if (!why.trim()) return { outcomeRecorded, learned: 0 };

  const model = readUserModel(dataRoot, realm);
  const filteredEntries = model.entries.filter(
    (e) => e.section === "standard" || e.section === "pattern",
  );
  const prompt = buildFeedbackPrompt(why, context, filteredEntries);

  const res = await llm.complete({
    system: prompt,
    messages: [{ role: "user", content: "Propose curation ops." }],
    task: "feedback",
  });

  const ops = parseObjectArray(res.text);
  const allowedOps = ops.filter(
    (o) =>
      (o["op"] === "add" || o["op"] === "edit") &&
      (o["section"] === "standard" || o["section"] === "pattern"),
  );

  const { added, edited } = applyCurationOps(dataRoot, realm, allowedOps, now);
  return { outcomeRecorded, learned: added + edited };
}
