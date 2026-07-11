// engine/src/kernel/usermodel/prepare.ts
// Governed prepareDeliverable — calls LLM once to draft the actual deliverable
// for a PredictedNeed, writes it to the outbox as a draft, and records a
// prepared ledger event.
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now` is a param.
// Immutability: all operations return fresh objects.
import type { LLMPort } from "../model/port.js";
import { type Realm } from "../realm.js";
import type { PredictedNeed } from "./predict.js";
import { draftToOutbox, listOutbox } from "../control/outbox.js";
import { recordPrepared, ANTICIPATION_PREPARED } from "../anticipation/events.js";

// ── Helpers ──────────────────────────────────────────────────────────────────

export function buildPreparePrompt(need: PredictedNeed): string {
  return [
    "You are a personal AI assistant. Draft the actual deliverable for the following need.",
    "Do NOT describe what to write — write the actual document, draft, or analysis itself.",
    "",
    `Need: ${need.need}`,
    `Kind: ${need.kind}`,
    `Rationale: ${need.rationale}`,
    "",
    "Write the complete deliverable now. Do not include preamble or metadata.",
  ].join("\n");
}

function truncateTitle(need: string): string {
  return need.length > 80 ? need.slice(0, 77) + "..." : need;
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function prepareDeliverable(args: {
  llm: LLMPort;
  dataRoot: string;
  realm: Realm;
  need: PredictedNeed;
  now: string;
}): Promise<{ outboxId: string } | { skipped: string }> {
  const { llm, dataRoot, realm, need, now } = args;

  const res = await llm.complete({
    system: buildPreparePrompt(need),
    messages: [{ role: "user", content: "Draft the deliverable now." }],
    task: "prepare",
  });

  const body = res.text;
  const title = truncateTitle(need.need);
  const kind = need.kind;

  try {
    const item = draftToOutbox(dataRoot, realm, { kind, title, body }, now);
    recordPrepared(dataRoot, { predictionId: need.predictionId, realm, outboxId: item.id }, now);
    return { outboxId: item.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { skipped: message };
  }
}
