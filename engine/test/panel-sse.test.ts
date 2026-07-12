// engine/test/panel-sse.test.ts — TDD: GET /api/events SSE stream (T4)
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as http from "node:http";
import { startPanelServer, type PanelServerHandle } from "../src/kernel/panel/server.js";
import { makePanelEvents } from "../src/kernel/panel/events.js";
import { initData } from "../src/cli/init.js";

function makeDataRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "janus-sse-test-"));
  initData(dir);
  return dir;
}

// Opens a raw GET request and resolves once headers arrive, leaving the
// response stream open for the caller to read further chunks from.
function openStream(
  url: string,
  headers: http.OutgoingHttpHeaders = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; res: http.IncomingMessage; req: http.ClientRequest }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers }, (res) => {
      resolve({ status: res.statusCode ?? 0, headers: res.headers, res, req });
    });
    req.on("error", reject);
  });
}

function nextChunk(res: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    res.once("data", (c: Buffer) => resolve(c.toString()));
    res.once("error", reject);
  });
}

describe("panel HTTP server — SSE /api/events", () => {
  const handles: PanelServerHandle[] = [];
  const roots: string[] = [];
  const reqs: http.ClientRequest[] = [];

  afterEach(async () => {
    for (const r of reqs) { try { r.destroy(); } catch { /* ignore */ } }
    reqs.length = 0;
    for (const h of handles) { try { await h.close(); } catch { /* ignore */ } }
    handles.length = 0;
    for (const r of roots) { try { rmSync(r, { recursive: true, force: true }); } catch { /* ignore */ } }
    roots.length = 0;
  });

  it("no token/cookie → 403 before any stream is opened", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const bus = makePanelEvents();
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token: "sse-token",
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
      events: bus,
    });
    handles.push(handle);

    const { status } = await openStream(`http://127.0.0.1:${handle.port}/api/events`);
    expect(status).toBe(403);
  });

  it("authorized GET /api/events streams text/event-stream; a bus emit arrives as a data: chunk", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const token = "sse-token-2";
    const bus = makePanelEvents();
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
      events: bus,
    });
    handles.push(handle);

    const { status, headers, res, req } = await openStream(
      `http://127.0.0.1:${handle.port}/api/events?token=${token}`,
    );
    reqs.push(req);
    expect(status).toBe(200);
    expect(headers["content-type"]).toContain("text/event-stream");

    const chunkPromise = nextChunk(res);
    bus.emit({ type: "chat-start", ts: "2026-06-24T00:00:01Z", threadId: "t1" });
    const chunk = await chunkPromise;
    expect(chunk).toContain("data: ");
    expect(chunk).toContain('"type":"chat-start"');

    req.destroy();
  });

  it("close() resolves even with an open SSE connection", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const token = "sse-token-3";
    const bus = makePanelEvents();
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
      events: bus,
    });

    const { req } = await openStream(`http://127.0.0.1:${handle.port}/api/events?token=${token}`);
    reqs.push(req);

    // close() must resolve promptly even though the SSE connection is still open.
    await handle.close();
    req.destroy();
  });
});
