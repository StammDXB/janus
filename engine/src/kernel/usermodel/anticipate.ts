// engine/src/kernel/usermodel/anticipate.ts
// Orchestrates the full anticipation loop:
//   1. updateUserModel (rescore outcomes + propose additions)
//   2. predictNeeds (governed LLM call)
//   3. prepareDeliverable for the top need (governed LLM call)
//   4. recordAnticipationRun (ledger event)
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now` is a param.
// Immutability: return fresh objects, never mutate.
import type { LLMPort } from "../model/port.js";
import { type Realm } from "../realm.js";
import { updateUserModel } from "./update.js";
import { predictNeeds } from "./predict.js";
import { prepareDeliverable } from "./prepare.js";
import { recordAnticipationRun } from "../anticipation/events.js";

export async function runAnticipation(args: {
  llm: LLMPort;
  dataRoot: string;
  realm: Realm;
  now: string;
}): Promise<{ predicted: number; preparedOutboxId: string | null }> {
  const { llm, dataRoot, realm, now } = args;

  await updateUserModel({ llm, dataRoot, realm, now });

  const needs = await predictNeeds({ llm, dataRoot, realm, now });

  let preparedOutboxId: string | null = null;
  if (needs.length > 0) {
    const top = [...needs].sort((a, b) => b.confidence - a.confidence)[0];
    const r = await prepareDeliverable({ llm, dataRoot, realm, need: top, now });
    preparedOutboxId = "outboxId" in r ? r.outboxId : null;
  }

  recordAnticipationRun(dataRoot, { realm, predicted: needs.length, preparedOutboxId }, now);

  return { predicted: needs.length, preparedOutboxId };
}
