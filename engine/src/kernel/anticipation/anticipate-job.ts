// engine/src/kernel/anticipation/anticipate-job.ts
// Unattended anticipation: runs the existing runAnticipation loop, builds the
// day's brief, and — only if the attention governor says post — mints a
// fresh chat thread and appends ONE assistant message as the first turn of
// the day, so Janus speaks first when the owner opens the panel. On skip,
// the reason is ledgered (never silent to the ledger, silent to the owner is
// the point). Business realm only (fail closed).
// Kernel purity: no Date.now() / Math.random() / argless new Date() — `now`
// is a param. Immutability: no mutation.
import type { LLMPort } from "../model/port.js";
import type { Realm } from "../realm.js";
import { runAnticipation } from "../usermodel/anticipate.js";
import { buildBrief, type Brief } from "../usermodel/brief.js";
import { decideBriefPost, BRIEF_POSTED, BRIEF_SKIPPED } from "./attention.js";
import { createThread, appendTurn } from "../chat-store.js";
import { appendLedger } from "../control/ledger.js";

export interface AnticipateJobResult {
  predicted: number;
  preparedOutboxId: string | null;
  briefPosted: boolean;
  skipReason: string | null;
  threadId: string | null;
}

function assertBusinessRealm(realm: Realm): void {
  if (realm !== "business") {
    throw new Error(`anticipate job is business-only, got "${realm}"`);
  }
}

// Pure, deterministic, owner-toned morning brief. Public-facing text: no em-dashes.
export function formatBriefMessage(brief: Brief, now: string): string {
  const date = now.slice(0, 10);
  const lines = [`Morning brief, ${date}.`, ""];
  for (const item of brief.items) {
    if (item.kind === "tray") {
      lines.push(`- Ready for review: ${item.title}`);
    } else {
      const pct = Math.round((item.confidence ?? 0) * 100);
      lines.push(`- Anticipating: ${item.title} (${pct}% confidence)`);
    }
  }
  return lines.join("\n");
}

export async function runAnticipateJob(args: {
  llm: LLMPort;
  dataRoot: string;
  realm: Realm;
  now: string;
}): Promise<AnticipateJobResult> {
  const { llm, dataRoot, realm, now } = args;
  assertBusinessRealm(realm);

  const { predicted, preparedOutboxId } = await runAnticipation({ llm, dataRoot, realm, now });
  const brief = buildBrief(dataRoot, realm, now);
  const decision = decideBriefPost(dataRoot, realm, brief, now);

  if (!decision.post) {
    appendLedger({
      type: BRIEF_SKIPPED, detail: `${realm}: ${decision.reason}`, autonomyLevel: "AUTO",
      payload: { realm, reason: decision.reason },
    }, now);
    return { predicted, preparedOutboxId, briefPosted: false, skipReason: decision.reason, threadId: null };
  }

  const threadId = createThread(dataRoot, realm, now);
  appendTurn(dataRoot, realm, threadId, { role: "assistant", content: formatBriefMessage(brief, now), ts: now });
  appendLedger({
    type: BRIEF_POSTED, detail: `${realm}: posted to ${threadId}`, autonomyLevel: "AUTO",
    payload: { realm, threadId, items: brief.items.length },
  }, now);

  return { predicted, preparedOutboxId, briefPosted: true, skipReason: null, threadId };
}
