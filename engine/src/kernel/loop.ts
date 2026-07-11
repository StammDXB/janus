import type { LLMPort } from "./model/port.js";
import type { Realm } from "./realm.js";
import { buildSystemPrompt } from "./prompt.js";
import { runToolLoop } from "./tools/loop.js";
import { V1_TOOLS } from "./tools/handlers.js";

// Sentinel used by non-CLI callers so retrieval recency stays deterministic.
// CLI handlers pass `new Date().toISOString()` instead.
const DEFAULT_NOW = "2000-01-01T00:00:00Z";

// No auto-write of memories inside runTask: capture stays explicit via
// `janus remember` to avoid incurring an LLM scorer call on every run.

export async function runTask(args: {
  task: string; realm: Realm; dataRoot: string; llm: LLMPort; now?: string;
}): Promise<{ output: string; model: string }> {
  const { task, realm, dataRoot, llm, now = DEFAULT_NOW } = args;

  const system = buildSystemPrompt(dataRoot, realm, task, now);
  const ctx = { dataRoot, realm, now };
  const out = await runToolLoop({
    llm,
    system,
    messages: [{ role: "user", content: task }],
    tools: V1_TOOLS,
    ctx,
    task: "task",
  });
  return { output: out.text, model: out.model };
}
