import type { Realm } from "../realm.js";
import type { AppleRunner } from "../integrations/apple.js";
import type { LLMPort } from "../model/port.js";
import type { AgentPort } from "../agent/port.js";

export type ToolAutonomy = "read" | "local-mutation" | "gated";

export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string };

export interface ToolCtx {
  dataRoot: string;
  realm: Realm;
  now: string;
  runner?: AppleRunner;
  // Present in live chat/run loops; absent in pure-read tests. Tools that need a
  // model (e.g. memory.reflect) must fail loud with a clear error when it's missing.
  llm?: LLMPort;
  // Injectable seam for web.fetch's governedWebFetch call (kernel/web/fetch.ts).
  // Absent in real chat/agent loops (falls back to the real global fetch);
  // tests inject a fake so the suite never touches the real network.
  fetchImpl?: typeof fetch;
  // Injectable factory for the agent.run (hands) tool: builds a GOVERNED agent
  // port (killswitch + budget + realm wall + sandbox) for a fresh jobId. Built
  // in the CLI layer and threaded down so the kernel stays pure. Absent in
  // pure-read tests, so the tool fails loud with a clear message.
  agentPortFactory?: (jobId: string) => AgentPort;
}

export interface Tool {
  name: string;
  description: string;
  autonomy: ToolAutonomy;
  validate(args: unknown): { ok: true; args: any } | { ok: false; error: string };
  handler(args: any, ctx: ToolCtx): Promise<ToolResult>;
}
