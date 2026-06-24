// engine/src/kernel/panel/chat-binding.ts
// Constructs ONE persistent ChatSession and returns a fn that calls session.send().
import type { Realm } from "../realm.js";
import type { LLMPort } from "../model/port.js";
import { ChatSession } from "../chat.js";

// ── makePanelChat ─────────────────────────────────────────────────────────

/**
 * Creates a persistent panel chat closure.
 *
 * A single ChatSession is constructed once — history is threaded across calls.
 * The returned function signature matches PanelServerCtx.chat:
 *   (msg: string, now: string) => Promise<{ reply: string; model: string }>
 */
export function makePanelChat(
  dataRoot: string,
  realm: Realm,
  llm: LLMPort,
): (msg: string, now: string) => Promise<{ reply: string; model: string }> {
  const session = new ChatSession({ dataRoot, realm, llm });

  return async (msg: string, now: string) => {
    return session.send(msg, now);
  };
}
