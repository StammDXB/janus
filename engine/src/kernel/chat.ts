import type { LLMPort, Message } from "./model/port.js";
import type { Realm } from "./realm.js";
import { resolveRealm } from "./realm.js";
import { buildSystemPrompt } from "./prompt.js";
import { runToolLoop } from "./tools/loop.js";
import { V1_TOOLS } from "./tools/handlers.js";

// ── Types ──────────────────────────────────────────────────────────────────

export interface ChatSessionArgs {
  dataRoot: string;
  realm: Realm;
  llm: LLMPort;
  initialHistory?: Message[]; // hydration — e.g. reopening a persisted thread
  onTurn?: (t: { user: string; assistant: string; now: string }) => Promise<void>;
  onToolCall?: (name: string) => void; // live activity feed hook (D3)
  agentPortFactory?: (jobId: string) => import("./agent/port.js").AgentPort;
}

export interface SendResult {
  reply: string;
  model: string;
}

// Order-preserving de-dup for the tool-use marker (a research turn may call
// corpus.search several times — show the name once).
function dedupe(names: string[]): string[] {
  return [...new Set(names)];
}

// ── ChatSession ────────────────────────────────────────────────────────────
//
// Maintains an in-session conversation history. On each send():
//   1. Rebuilds the system prompt fresh (memory retrieval is turn-scoped).
//   2. Appends the user message to history.
//   3. Calls llm.complete({ system, messages: history }).
//   4. Appends the assistant reply to history.
//
// Pure and unit-testable — no Date.now() / new Date() inside;
// callers must pass `now` as an ISO string.

export class ChatSession {
  private dataRoot: string;
  private realm: Realm;
  private llm: LLMPort;
  private history: Message[];
  private onTurn?: (t: { user: string; assistant: string; now: string }) => Promise<void>;
  private onToolCall?: (name: string) => void;
  private agentPortFactory?: (jobId: string) => import("./agent/port.js").AgentPort;

  constructor(args: ChatSessionArgs) {
    this.dataRoot = args.dataRoot;
    this.realm = args.realm;
    this.llm = args.llm;
    this.history = args.initialHistory ? [...args.initialHistory] : [];
    this.onTurn = args.onTurn;
    this.onToolCall = args.onToolCall;
    this.agentPortFactory = args.agentPortFactory;
  }

  getRealm(): Realm {
    return this.realm;
  }

  // Validates via resolveRealm — throws if realm is "shared" or unknown.
  setRealm(realm: string): void {
    this.realm = resolveRealm(realm);
  }

  getHistory(): readonly Message[] {
    return this.history;
  }

  clearHistory(): void {
    this.history = [];
  }

  async send(userText: string, now: string): Promise<SendResult> {
    const system = buildSystemPrompt(this.dataRoot, this.realm, userText, now);
    const ctx = { dataRoot: this.dataRoot, realm: this.realm, now, llm: this.llm, agentPortFactory: this.agentPortFactory };

    const messages: Message[] = [
      ...this.history,
      { role: "user", content: userText },
    ];

    const out = await runToolLoop({
      llm: this.llm,
      system,
      messages,
      tools: V1_TOOLS,
      ctx,
      task: "chat",
      onToolCall: this.onToolCall,
    });

    // Show and remember which tools actually ran this turn. The intermediate
    // round-trips stay elided (they can be large), but a compact marker means
    // the model's later self-audit no longer sees a bare claim with no tool
    // call behind it and wrongly conclude it fabricated — the exact failure
    // that made Janus disown real work. It also makes the transcript honest and
    // Claude-Code-like: every reply that used tools says so.
    const reply = out.toolsUsed.length > 0
      ? `${out.text}\n\n〈ran: ${dedupe(out.toolsUsed).join(", ")}〉`
      : out.text;

    this.history = [
      ...this.history,
      { role: "user", content: userText },
      { role: "assistant", content: reply },
    ];

    if (this.onTurn) {
      await this.onTurn({ user: userText, assistant: reply, now });
    }

    return { reply, model: out.model };
  }
}
