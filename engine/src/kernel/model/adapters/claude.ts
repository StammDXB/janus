// Provider zone: ALL @anthropic-ai/claude-agent-sdk specifics are quarantined here.
// Nothing above this file may import from the SDK.
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { CompleteRequest, CompleteResult, LLMPort } from "../port.js";

export class ClaudeAdapter implements LLMPort {
  constructor(private model = process.env.JANUS_MODEL || "claude-opus-4-8") {}

  async complete(req: CompleteRequest): Promise<CompleteResult> {
    const systemPrompt = req.system || undefined;
    const lastUserContent = buildPrompt(req);

    let resultText: string | undefined;

    let errorSubtype: string | undefined;

    for await (const message of query({
      prompt: lastUserContent,
      options: {
        ...(systemPrompt ? { systemPrompt } : {}),
        model: this.model,
        // Pure-completion brain: no agentic tools, no ambient Claude Code config.
        // Janus orchestrates its own tools; the model layer is text-in / text-out.
        // allowedTools:[] denies all tools; settingSources:[] prevents loading the
        // user's ~/.claude skills/tools/hooks (isolation + correctness).
        allowedTools: [],
        settingSources: [],
        // maxTurns counts tool-use round trips. With tools denied, a completion needs
        // zero — but the model occasionally still emits a denied tool_use, which costs
        // a round trip. Headroom lets it recover into a final text answer instead of
        // tripping "Reached maximum number of turns". No tools => this cannot run away.
        maxTurns: 8,
      },
    })) {
      if (message.type === "result") {
        if (message.subtype === "success") resultText = message.result;
        else errorSubtype = message.subtype;
      }
    }

    if (resultText === undefined) {
      throw new Error(
        `ClaudeAdapter: no success result from SDK${errorSubtype ? ` (subtype: ${errorSubtype})` : ""}`,
      );
    }

    return { text: resultText, model: this.model };
  }
}

export function buildPrompt(req: CompleteRequest): string {
  // Combine prior conversation turns into the prompt string.
  // The SDK's query() function is single-turn by design (maxTurns=1),
  // so we flatten multi-turn history into a single user prompt.
  // Both roles are labelled symmetrically so the model can distinguish turns.
  const parts = req.messages.map((m) =>
    m.role === "assistant" ? `Assistant: ${m.content}` : `User: ${m.content}`
  );
  return parts.join("\n\n");
}
