// engine/src/kernel/memory/episode.ts
// Per-turn episodic memory: the mechanical chat-turn log that nightly reflect
// distills into durable semantic facts. Distinct from memory.remember (a
// judged, model-initiated semantic write): this is a StubScorer-fixed,
// no-extra-model-call record of every turn, still passing through the same
// secret gate.
import type { Realm } from "../realm.js";
import { rememberMemory, type RememberResult } from "./remember.js";
import { StubScorer } from "./scorer.js";
import { appendLedger } from "../control/ledger.js";

// ── recordEpisodicTurn ──────────────────────────────────────────────────────

const EPISODE_IMPORTANCE = 5; // fixed — no model call per turn
const EXCERPT_LIMIT = 400;

export interface RecordEpisodicTurnArgs {
  dataRoot: string;
  realm: Realm;
  user: string;
  assistant: string;
  now: string;
}

export async function recordEpisodicTurn(args: RecordEpisodicTurnArgs): Promise<RememberResult> {
  const body =
    `Chat turn — user: ${args.user.slice(0, EXCERPT_LIMIT)} | janus: ${args.assistant.slice(0, EXCERPT_LIMIT)}`;

  return rememberMemory({
    dataRoot: args.dataRoot,
    realm: args.realm,
    body,
    mtype: "episodic",
    provenance: "agent",
    tags: ["chat-turn"],
    now: args.now,
    scorer: new StubScorer(EPISODE_IMPORTANCE),
  });
}

// ── makeEpisodicOnTurn ───────────────────────────────────────────────────────
//
// The single onTurn helper shared by CLI chat (janus.ts) and the panel binding
// (chat-binding.ts) — one hook point, no double-write. A memory-write failure
// must never eat a chat reply, and must never be silent: caught here and
// appended to the ledger instead of thrown.

export type ChatTurnHook = (t: { user: string; assistant: string; now: string }) => Promise<void>;

export function makeEpisodicOnTurn(dataRoot: string, realm: Realm): ChatTurnHook {
  return async (t) => {
    try {
      await recordEpisodicTurn({ dataRoot, realm, user: t.user, assistant: t.assistant, now: t.now });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      appendLedger(dataRoot, { type: "memory-write-failed", detail: msg, autonomyLevel: "AUTO" }, t.now);
    }
  };
}
