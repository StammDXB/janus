import * as http from "node:http";
import type * as net from "node:net";
import type { Realm } from "../realm.js";
import { handlePanelRequest, isAuthorized, type PanelServerCtx } from "./server-core.js";
import type { PanelChatApi } from "./chat-binding.js";
import type { PanelEvent, PanelEvents } from "./events.js";

export interface StartPanelServerArgs {
  dataRoot: string;
  realm: Realm;
  port: number;
  token: string;
  chat: (msg: string, now: string) => Promise<{ reply: string; model: string; threadId?: string }>;
  action: (name: string, args: unknown, now: string) => Promise<{ ok: boolean; detail?: string }>;
  now?: () => string;
  chatApi?: PanelChatApi;
  events?: PanelEvents;
  health?: () => { gitSha: string; distHash: string };
}

// SSE heartbeat interval — keeps intermediaries (and dead-connection detection)
// happy without spamming the stream. unref()'d so an open connection never
// keeps the process (or a test's event loop) alive on its own.
const SSE_HEARTBEAT_MS = 15_000;

function writeSseEvent(res: http.ServerResponse, e: PanelEvent): void {
  res.write(`data: ${JSON.stringify(e)}\n\n`);
}

export interface PanelServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

function collectBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    req.on("end", () => { resolve(Buffer.concat(chunks).toString()); });
    req.on("error", () => { resolve(""); });
  });
}

function parseBody(raw: string): unknown {
  if (!raw) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
}

// Tiny local Cookie-header parser — no new dependency for a one-line split.
function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const pairs = header.split("; ").map((pair): [string, string] => {
    const idx = pair.indexOf("=");
    return idx === -1 ? [pair, ""] : [pair.slice(0, idx), pair.slice(idx + 1)];
  });
  return Object.fromEntries(pairs);
}

export async function startPanelServer(args: StartPanelServerArgs): Promise<PanelServerHandle> {
  const { dataRoot, realm, port, token, chat, action, chatApi, events, health } = args;
  const nowFn = args.now ?? (() => new Date().toISOString());

  const ctx: PanelServerCtx = { dataRoot, realm, token, now: nowFn, chat, action, chatApi, health };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const query = Object.fromEntries(url.searchParams.entries());
    const cookies = parseCookies(req.headers.cookie);

    // SSE is a streaming response — handled at this raw http layer, not
    // through handlePanelRequest's single-shot request/response core (D3).
    if (req.method === "GET" && url.pathname === "/api/events") {
      if (!events || !isAuthorized(query, cookies, token)) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "forbidden" }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.flushHeaders(); // SSE clients wait on headers; writeHead alone buffers until first write.
      const unsubscribe = events.subscribe((e) => writeSseEvent(res, e));
      const heartbeat = setInterval(() => { res.write(": ping\n\n"); }, SSE_HEARTBEAT_MS);
      heartbeat.unref();
      req.on("close", () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
      return;
    }

    const rawBody = req.method === "POST" ? await collectBody(req) : "";
    const body = parseBody(rawBody);

    let panelRes;
    try {
      panelRes = await handlePanelRequest(
        { method: req.method ?? "GET", path: url.pathname, query, body, cookies },
        ctx,
      );
    } catch {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "internal error" }));
      return;
    }

    const headers: http.OutgoingHttpHeaders = { "content-type": panelRes.contentType };
    if (panelRes.setCookie) headers["set-cookie"] = panelRes.setCookie;
    res.writeHead(panelRes.status, headers);
    res.end(panelRes.body);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => { resolve(); });
  });

  const addr = server.address() as net.AddressInfo;
  const actualPort = addr.port;
  const url = `http://127.0.0.1:${actualPort}/?token=${token}`;

  // An open SSE connection is a long-lived socket that server.close() would
  // otherwise wait on forever — closeAllConnections() forces it, so close()
  // still resolves promptly and test teardown never hangs.
  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      server.close((err) => { if (err) reject(err); else resolve(); });
      server.closeAllConnections();
    });

  return { url, port: actualPort, close };
}
