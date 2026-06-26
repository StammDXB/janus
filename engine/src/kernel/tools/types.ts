import type { Realm } from "../realm.js";
import type { AppleRunner } from "../integrations/apple.js";
import type { LLMPort } from "../model/port.js";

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
}

export interface Tool {
  name: string;
  description: string;
  autonomy: ToolAutonomy;
  validate(args: unknown): { ok: true; args: any } | { ok: false; error: string };
  handler(args: any, ctx: ToolCtx): Promise<ToolResult>;
}
