// engine/src/kernel/tools/web-tools.ts
// web.fetch — the only model-reachable way external web content enters
// Janus (S7 §1.2/§1.3). validate() rejects malformed/non-web urls at the
// tool boundary; the handler refuses unless the operator has both enabled
// web AND allowlisted at least one host, then delegates to governedWebFetch
// for the deny-by-default allowlist/scheme/size/secret/redirect enforcement
// and the quarantine fence. The SDK's own WebFetch/WebSearch stay OS-denied
// (kernel/control/agent-guard.ts) — this is the single governed egress.

import type { Tool, ToolCtx, ToolResult } from "./types.js";
import { loadControlConfig } from "../control/config.js";
import { governedWebFetch, WebFetchDeniedError } from "../web/fetch.js";
import { loadWebAllowlist } from "../web/allowlist.js";

const WEB_DISABLED_MESSAGE =
  "web is disabled — enable with: janus web enable && janus web allow <domain>";

function wrapError(name: string, e: unknown): ToolResult {
  return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
}

export const webFetchTool: Tool = {
  name: "web.fetch",
  description:
    "Fetch a web page through the governed allowlisted egress. Returns the content quarantine-fenced as untrusted DATA. Requires the operator to have enabled web and allowlisted the host.",
  autonomy: "read",
  validate(args) {
    if (typeof args !== "object" || args === null) {
      return { ok: false, error: "args must be an object" };
    }
    const { url } = args as Record<string, unknown>;
    if (typeof url !== "string" || url.trim() === "") {
      return { ok: false, error: "args.url must be a non-empty string" };
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, error: `args.url must be a valid absolute URL: ${url}` };
    }
    if (parsed.protocol !== "https:") {
      return { ok: false, error: `args.url must use https: (got ${parsed.protocol})` };
    }
    return { ok: true, args: { url } };
  },
  async handler(args, ctx: ToolCtx): Promise<ToolResult> {
    try {
      const config = loadControlConfig();
      const allowlist = loadWebAllowlist();
      if (!config.webEnabled || allowlist.allow.length === 0) {
        return { ok: false, error: WEB_DISABLED_MESSAGE };
      }
      const result = await governedWebFetch(args.url, ctx.now, { fetchImpl: ctx.fetchImpl });
      return {
        ok: true,
        data: { fenced: result.fenced, url: result.url, host: result.host, bytes: result.bytes },
      };
    } catch (e) {
      if (e instanceof WebFetchDeniedError) {
        return { ok: false, error: `web.fetch denied (${e.reason}): ${e.message}` };
      }
      return wrapError("web.fetch", e);
    }
  },
};

// NOTE: named singular (not WEB_TOOLS) to avoid any confusion with
// kernel/control/agent-guard.ts's WEB_TOOLS constant, which is the disjoint
// SDK-built-in deny list ("WebFetch"/"WebSearch") — unrelated to this tool.
export const KERNEL_WEB_TOOLS: Tool[] = [webFetchTool];
