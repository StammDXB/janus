import type { Realm } from "../realm.js";
import type { AppleRunner } from "../integrations/apple.js";

export type ToolAutonomy = "read" | "local-mutation" | "gated";

export type ToolResult = { ok: true; data: unknown } | { ok: false; error: string };

export interface ToolCtx {
  dataRoot: string;
  realm: Realm;
  now: string;
  runner?: AppleRunner;
}

export interface Tool {
  name: string;
  description: string;
  autonomy: ToolAutonomy;
  validate(args: unknown): { ok: true; args: any } | { ok: false; error: string };
  handler(args: any, ctx: ToolCtx): Promise<ToolResult>;
}
