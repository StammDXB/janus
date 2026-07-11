// Provider zone: ALL @anthropic-ai/claude-agent-sdk specifics are quarantined here.
// Nothing above this file may import from the SDK.
import { query } from "@anthropic-ai/claude-agent-sdk";
import type { CompleteRequest, CompleteResult, LLMPort, TokenUsage } from "../port.js";

export class ClaudeAdapter implements LLMPort {
  async complete(req: CompleteRequest): Promise<CompleteResult> {
    const model = req.model;
    if (!model) {
      throw new Error(
        "ClaudeAdapter: req.model missing — all calls must pass through the policy router",
      );
    }

    const systemPrompt = req.system || undefined;
    const lastUserContent = buildPrompt(req);

    let resultText: string | undefined;
    let usage: TokenUsage | undefined;
    let costUSD: number | undefined;

    let errorSubtype: string | undefined;

    for await (const message of query({
      prompt: lastUserContent,
      options: {
        ...(systemPrompt ? { systemPrompt } : {}),
        ...buildQueryOptions(model),
      },
    })) {
      if (message.type === "result") {
        if (message.subtype === "success") {
          resultText = message.result;
          costUSD = message.total_cost_usd;
          usage = mapUsage(message.usage);
        } else {
          errorSubtype = message.subtype;
        }
      }
    }

    if (resultText === undefined) {
      throw new Error(
        `ClaudeAdapter: no success result from SDK${errorSubtype ? ` (subtype: ${errorSubtype})` : ""}`,
      );
    }

    return { text: resultText, model, usage, costUSD };
  }
}

// Maps the SDK's snake_case BetaUsage shape onto our camelCase TokenUsage.
// `undefined` in, `undefined` out — a result without usage stays uncounted so
// governed-port falls back to estimateTokens rather than treating 0 as real.
function mapUsage(sdkUsage: unknown): TokenUsage | undefined {
  if (!sdkUsage || typeof sdkUsage !== "object") return undefined;
  const u = sdkUsage as Record<string, unknown>;
  return {
    inputTokens: Number(u.input_tokens) || 0,
    outputTokens: Number(u.output_tokens) || 0,
    cacheReadInputTokens: Number(u.cache_read_input_tokens) || 0,
    cacheCreationInputTokens: Number(u.cache_creation_input_tokens) || 0,
  };
}

// Pure-completion brain: no agentic tools, no ambient Claude Code config.
// Janus orchestrates its own tools; the model layer is text-in / text-out.
// tools:[] removes tool definitions from the model's context entirely — the
// model is never told tools exist, so it never emits a tool_use to deny.
// allowedTools (the auto-approval knob) is the WRONG knob: it still advertises
// tools and lets the model call them, just without a permission prompt.
// settingSources:[] prevents loading the user's ~/.claude skills/tools/hooks
// (isolation + correctness). maxTurns: with no tools advertised, a completion
// needs zero tool-use round trips — 2 is headroom, not tool-denial recovery.
export function buildQueryOptions(
  model: string,
): { model: string; tools: []; settingSources: []; maxTurns: number } {
  return { model, tools: [], settingSources: [], maxTurns: 2 };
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
