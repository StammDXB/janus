import { readFileSync } from "node:fs";
import { createHash, timingSafeEqual } from "node:crypto";
import type { Realm } from "../realm.js";
import { layoutPath, parseLayout, DEFAULT_LAYOUT, type PanelLayout } from "./layout.js";
import { gatherPanelData } from "./data.js";
import { renderLivePanel, renderCockpitNode, renderTruthStrip } from "./render-live.js";
import type { PanelChatApi } from "./chat-binding.js";
import type { ThreadMessage } from "../chat-store.js";
import { renderMarkdownSafe } from "./markdown.js";
import { KillswitchEngagedError } from "../control/killswitch.js";
import { BudgetExceededError } from "../control/budget.js";
import { PersonalRealmCloudWallError } from "../model/realm-guard.js";

export interface PanelRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body?: unknown;
  cookies?: Record<string, string>;
}

export interface PanelResponse {
  status: number;
  contentType: string;
  body: string;
  setCookie?: string;
}

const COOKIE_NAME = "janus_token";

// Timing-safe token check that accepts either the bookmarkable ?token= query
// param or the HttpOnly cookie set by GET / on first visit (D4) — never both
// required, either is sufficient.
export function isAuthorized(
  query: Record<string, string>,
  cookies: Record<string, string> | undefined,
  token: string,
): boolean {
  const provided = query.token ?? cookies?.[COOKIE_NAME];
  if (typeof provided !== "string" || provided.length === 0) return false;
  const providedBuf = Buffer.from(provided);
  const tokenBuf = Buffer.from(token);
  if (providedBuf.length !== tokenBuf.length) return false;
  return timingSafeEqual(providedBuf, tokenBuf);
}

// The HttpOnly + SameSite=Strict cookie set on a valid ?token= visit to GET /
// so the page's own script never has to see or inline the loopback token.
function tokenCookie(token: string): string {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict`;
}

export interface PanelServerCtx {
  dataRoot: string;
  realm: Realm;
  token: string;
  now: () => string;
  chat: (msg: string, now: string) => Promise<{ reply: string; model: string; threadId?: string }>;
  action: (name: string, args: unknown, now: string) => Promise<{ ok: boolean; detail?: string }>;
  chatApi?: PanelChatApi;
  // Self-repair hot-reload (§1.3): the boot shim, launchd, and a terminal
  // `curl` all need an unauthenticated liveness probe. Optional so every
  // existing ctx literal in the test suite keeps compiling unchanged;
  // production wiring (cli/janus.ts) always supplies it.
  health?: () => { gitSha: string; distHash: string };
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

// Server-renders each assistant turn's markdown once, here, so the client
// only ever sets innerHTML from a server-produced field (D5) — user turns
// keep no html field and stay rendered via textContent on the client.
function withRenderedHtml(messages: ThreadMessage[]): (ThreadMessage & { html?: string })[] {
  return messages.map((m) => (m.role === "assistant" ? { ...m, html: renderMarkdownSafe(m.content) } : m));
}

// Maps a thrown chat error to a human-readable, machine-routable body. Never a
// bare 500 — the client always gets {ok:false, code, error} it can render.
function chatErrorResponse(err: unknown): PanelResponse {
  const body = (() => {
    if (err instanceof KillswitchEngagedError) return { ok: false, code: "paused", error: err.message };
    if (err instanceof BudgetExceededError) return { ok: false, code: "budget", error: err.message };
    if (err instanceof PersonalRealmCloudWallError) return { ok: false, code: "realm-wall", error: err.message };
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, code: "model-error", error: message };
  })();
  return { status: 200, contentType: "application/json", body: JSON.stringify(body) };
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
    // Only the bookmarkable ?token= entry re-issues the cookie — a request
    // already authorized via cookie has nothing new to set.
    const setCookie = req.query.token === ctx.token ? tokenCookie(ctx.token) : undefined;
    return {
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: renderLivePanel(layout, data),
      setCookie,
    };
  }

  if (method === "GET" && path === "/api/cockpit") {
    const layout = loadLayout(ctx);
    const data = await gatherPanelData(ctx.dataRoot, ctx.now(), ctx.realm);
    const html = layout.panels.map((n) => renderCockpitNode(n, data)).join("\n");
    const strip = renderTruthStrip(data);
    return { status: 200, contentType: "application/json", body: JSON.stringify({ html, strip }) };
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
    if (typeof b.message !== "string" || b.message.trim() === "") {
      return {
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: false, code: "bad-request", error: "message must be a non-empty string" }),
      };
    }
    try {
      const r = await ctx.chat(b.message, ctx.now());
      const body = { reply: r.reply, replyHtml: renderMarkdownSafe(r.reply), threadId: r.threadId };
      return { status: 200, contentType: "application/json", body: JSON.stringify(body) };
    } catch (err) {
      return chatErrorResponse(err);
    }
  }

  if (method === "GET" && path === "/api/chat") {
    if (!ctx.chatApi) return NOT_FOUND;
    const active = ctx.chatApi.getActive();
    const body = { ...active, messages: withRenderedHtml(active.messages) };
    return { status: 200, contentType: "application/json", body: JSON.stringify(body) };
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
    const opened = ctx.chatApi.openThread(b.id);
    const body = { ...opened, messages: withRenderedHtml(opened.messages) };
    return { status: 200, contentType: "application/json", body: JSON.stringify(body) };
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
  // Health is an unauthenticated loopback liveness probe (§1.3) — the boot
  // shim, launchd, and a terminal `curl` all need it to work with no token.
  if (req.method === "GET" && req.path === "/api/health") {
    const { gitSha, distHash } = ctx.health ? ctx.health() : { gitSha: "unknown", distHash: "unknown" };
    return { status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, gitSha, distHash }) };
  }
  if (!isAuthorized(req.query, req.cookies, ctx.token)) return FORBIDDEN;
  try {
    return await routeRequest(req, ctx);
  } catch {
    return INTERNAL_ERROR;
  }
}
