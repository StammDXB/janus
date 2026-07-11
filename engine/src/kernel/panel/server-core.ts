import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { Realm } from "../realm.js";
import { layoutPath, parseLayout, DEFAULT_LAYOUT, type PanelLayout } from "./layout.js";
import { gatherPanelData } from "./data.js";
import { renderLivePanel, renderCockpitNode } from "./render-live.js";
import type { PanelChatApi } from "./chat-binding.js";

export interface PanelRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body?: unknown;
}

export interface PanelResponse {
  status: number;
  contentType: string;
  body: string;
}

export interface PanelServerCtx {
  dataRoot: string;
  realm: Realm;
  token: string;
  now: () => string;
  chat: (msg: string, now: string) => Promise<{ reply: string; model: string; threadId?: string }>;
  action: (name: string, args: unknown, now: string) => Promise<{ ok: boolean; detail?: string }>;
  chatApi?: PanelChatApi;
}

const FORBIDDEN: PanelResponse = {
  status: 403,
  contentType: "application/json",
  body: JSON.stringify({ error: "forbidden" }),
};

const NOT_FOUND: PanelResponse = {
  status: 404,
  contentType: "application/json",
  body: JSON.stringify({ error: "not found" }),
};

const INTERNAL_ERROR: PanelResponse = {
  status: 500,
  contentType: "application/json",
  body: JSON.stringify({ error: "internal error" }),
};

export function generatePanelToken(seed: string): string {
  return createHash("sha256").update(seed).digest("hex").slice(0, 32);
}

// Reads the operator-signed layout file, falling back to DEFAULT_LAYOUT when
// it is missing or unparseable. The sole source of layout truth for both the
// initial page render (GET /) and the live-refresh render (GET /api/cockpit) —
// one renderer, one layout lookup.
function loadLayout(ctx: PanelServerCtx): PanelLayout {
  try {
    const contents = readFileSync(layoutPath(ctx.dataRoot), "utf8");
    return parseLayout(contents);
  } catch {
    return DEFAULT_LAYOUT;
  }
}

async function routeRequest(req: PanelRequest, ctx: PanelServerCtx): Promise<PanelResponse> {
  const { method, path } = req;

  if (method === "GET" && path === "/") {
    const layout = loadLayout(ctx);
    const data = await gatherPanelData(ctx.dataRoot, ctx.now(), ctx.realm);
    return {
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: renderLivePanel(layout, data, ctx.token),
    };
  }

  if (method === "GET" && path === "/api/cockpit") {
    const layout = loadLayout(ctx);
    const data = await gatherPanelData(ctx.dataRoot, ctx.now(), ctx.realm);
    const html = layout.panels.map((n) => renderCockpitNode(n, data)).join("\n");
    return { status: 200, contentType: "application/json", body: JSON.stringify({ html }) };
  }

  if (method === "GET" && path === "/api/state") {
    const data = await gatherPanelData(ctx.dataRoot, ctx.now(), ctx.realm);
    return { status: 200, contentType: "application/json", body: JSON.stringify(data) };
  }

  if (method === "POST" && path === "/api/action") {
    const b = req.body as { name: string; args: unknown };
    const r = await ctx.action(b.name, b.args, ctx.now());
    return { status: 200, contentType: "application/json", body: JSON.stringify(r) };
  }

  if (method === "POST" && path === "/api/chat") {
    const b = req.body as { message: string };
    const r = await ctx.chat(b.message, ctx.now());
    return { status: 200, contentType: "application/json", body: JSON.stringify({ reply: r.reply, threadId: r.threadId }) };
  }

  if (method === "GET" && path === "/api/chat") {
    if (!ctx.chatApi) return NOT_FOUND;
    return { status: 200, contentType: "application/json", body: JSON.stringify(ctx.chatApi.getActive()) };
  }

  if (method === "POST" && path === "/api/chat/new") {
    if (!ctx.chatApi) return NOT_FOUND;
    return { status: 200, contentType: "application/json", body: JSON.stringify(ctx.chatApi.newThread(ctx.now())) };
  }

  if (method === "GET" && path === "/api/chat/threads") {
    if (!ctx.chatApi) return NOT_FOUND;
    return { status: 200, contentType: "application/json", body: JSON.stringify({ threads: ctx.chatApi.listThreads() }) };
  }

  if (method === "POST" && path === "/api/chat/open") {
    if (!ctx.chatApi) return NOT_FOUND;
    const b = req.body as { id: string };
    return { status: 200, contentType: "application/json", body: JSON.stringify(ctx.chatApi.openThread(b.id)) };
  }

  return NOT_FOUND;
}

const FAVICON: PanelResponse = {
  status: 204,
  contentType: "image/x-icon",
  body: "",
};

export async function handlePanelRequest(req: PanelRequest, ctx: PanelServerCtx): Promise<PanelResponse> {
  // Favicon is a harmless browser auto-request — return empty 204 before token check.
  if (req.method === "GET" && req.path === "/favicon.ico") return FAVICON;
  if (req.query.token !== ctx.token) return FORBIDDEN;
  try {
    return await routeRequest(req, ctx);
  } catch {
    return INTERNAL_ERROR;
  }
}
