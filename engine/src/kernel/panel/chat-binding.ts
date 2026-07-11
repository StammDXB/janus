// engine/src/kernel/panel/chat-binding.ts
// Wires the pure ChatSession onto the pure chat-store, giving the panel a
// small controller: one active ChatSession, backed by JSONL threads on disk
// so chat survives a browser refresh AND a daemon restart.
import type { Realm } from "../realm.js";
import type { LLMPort, Message } from "../model/port.js";
import { ChatSession } from "../chat.js";
import { makeEpisodicOnTurn } from "../memory/episode.js";
import {
  appendTurn,
  createThread,
  activeThreadId,
  listThreads as listThreadsStore,
  readThread,
  setActiveThread,
  type ThreadMessage,
  type ThreadSummary,
} from "../chat-store.js";

// The LLM prompt cannot grow unboundedly across a long thread's lifetime — the
// JSONL file keeps the full history, but the in-memory ChatSession only
// hydrates the most recent turns.
const HYDRATE_LIMIT = 40;

export interface PanelChatApi {
  send(msg: string, now: string): Promise<{ reply: string; model: string; threadId: string }>;
  getActive(): { threadId: string | null; messages: ThreadMessage[] };
  newThread(now: string): { threadId: string };
  openThread(id: string): { threadId: string; messages: ThreadMessage[] };
  listThreads(): ThreadSummary[];
}

function toMessages(msgs: ThreadMessage[]): Message[] {
  return msgs.map((m) => ({ role: m.role, content: m.content }));
}

/**
 * Creates a persistent panel chat controller.
 *
 * On construction, if a thread was already active for this realm (persisted
 * from a prior process), the ChatSession is hydrated from it — chat survives
 * a daemon restart, not just a browser refresh.
 */
export function makePanelChat(dataRoot: string, realm: Realm, llm: LLMPort): PanelChatApi {
  const onTurn = makeEpisodicOnTurn(dataRoot, realm);
  let activeId = activeThreadId(dataRoot, realm);
  let session = new ChatSession({
    dataRoot,
    realm,
    llm,
    onTurn,
    initialHistory: activeId ? toMessages(readThread(dataRoot, realm, activeId).slice(-HYDRATE_LIMIT)) : undefined,
  });

  return {
    async send(msg: string, now: string) {
      if (!activeId) {
        activeId = createThread(dataRoot, realm, now);
      }
      const result = await session.send(msg, now);
      appendTurn(dataRoot, realm, activeId, { role: "user", content: msg, ts: now });
      appendTurn(dataRoot, realm, activeId, { role: "assistant", content: result.reply, ts: now });
      return { reply: result.reply, model: result.model, threadId: activeId };
    },

    getActive() {
      if (!activeId) return { threadId: null, messages: [] };
      return { threadId: activeId, messages: readThread(dataRoot, realm, activeId) };
    },

    newThread(now: string) {
      activeId = createThread(dataRoot, realm, now);
      session = new ChatSession({ dataRoot, realm, llm, onTurn });
      return { threadId: activeId };
    },

    openThread(id: string) {
      const full = readThread(dataRoot, realm, id); // throws on an invalid id (chokepoint)
      setActiveThread(dataRoot, realm, id);
      activeId = id;
      session = new ChatSession({ dataRoot, realm, llm, onTurn, initialHistory: toMessages(full.slice(-HYDRATE_LIMIT)) });
      return { threadId: id, messages: full };
    },

    listThreads() {
      return listThreadsStore(dataRoot, realm);
    },
  };
}
