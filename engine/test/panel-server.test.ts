import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as http from "node:http";
import { startPanelServer, type PanelServerHandle } from "../src/kernel/panel/server.js";
import { generatePanelToken } from "../src/kernel/panel/server-core.js";
import { initData } from "../src/cli/init.js";

const token = generatePanelToken("test-seed-1234");

function makeDataRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "janus-server-test-"));
  initData(dir);
  return dir;
}

async function fetchJson(url: string): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url);
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function postJson(url: string, data: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

describe("panel HTTP server", () => {
  const handles: PanelServerHandle[] = [];
  const roots: string[] = [];

  afterEach(async () => {
    for (const h of handles) { try { await h.close(); } catch { /* ignore */ } }
    handles.length = 0;
    for (const r of roots) { try { rmSync(r, { recursive: true, force: true }); } catch { /* ignore */ } }
    roots.length = 0;
  });

  it("1: GET /api/state without token → 403", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
    });
    handles.push(handle);

    const baseUrl = `http://127.0.0.1:${handle.port}`;
    const { status, body } = await fetchJson(`${baseUrl}/api/state`);
    expect(status).toBe(403);
    expect((body as Record<string, unknown>).error).toBe("forbidden");
  });

  it("1b: GET /api/health with NO token → 200 + the injected {gitSha, distHash}", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
      health: () => ({ gitSha: "deadbeef", distHash: "cafef00d" }),
    });
    handles.push(handle);

    const { status, body } = await fetchJson(`http://127.0.0.1:${handle.port}/api/health`);
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, gitSha: "deadbeef", distHash: "cafef00d" });
  });

  it("2: GET /api/state with token → 200 + killswitch key present", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
    });
    handles.push(handle);

    const url = `http://127.0.0.1:${handle.port}/api/state?token=${token}`;
    const { status, body } = await fetchJson(url);
    expect(status).toBe(200);
    expect(body).toHaveProperty("killswitch");
  });

  it("3: POST /api/action with token → fake action called", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const actionCalls: string[] = [];
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => {
        actionCalls.push(name);
        return { ok: true, detail: name };
      },
      now: () => "2026-06-24T00:00:00Z",
    });
    handles.push(handle);

    const url = `http://127.0.0.1:${handle.port}/api/action?token=${token}`;
    const { status, body } = await postJson(url, { name: "x" });
    expect(status).toBe(200);
    expect(actionCalls).toContain("x");
    expect((body as Record<string, unknown>).ok).toBe(true);
  });

  it("4: server binds to 127.0.0.1", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
    });
    handles.push(handle);

    expect(handle.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
  });

  it("5: close() resolves and port stops accepting connections", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const handle = await startPanelServer({
      dataRoot,
      realm: "business",
      port: 0,
      token,
      chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: async (name) => ({ ok: true, detail: name }),
      now: () => "2026-06-24T00:00:00Z",
    });

    const port = handle.port;
    await handle.close();

    // Verify port is no longer accepting connections
    await expect(
      new Promise<void>((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
          res.resume();
          resolve();
        });
        req.on("error", reject);
      }),
    ).rejects.toThrow();

    rmSync(dataRoot, { recursive: true, force: true });
  });
});
