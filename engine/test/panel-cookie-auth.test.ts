import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as http from "node:http";
import {
  handlePanelRequest,
  isAuthorized,
  type PanelServerCtx,
  type PanelRequest,
} from "../src/kernel/panel/server-core.js";
import { startPanelServer, type PanelServerHandle } from "../src/kernel/panel/server.js";
import { initData } from "../src/cli/init.js";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-cookie-auth-"));
  initData(d);
  return d;
}

function fakeCtx(scratchDir: string, token = "testtoken"): PanelServerCtx {
  return {
    dataRoot: scratchDir,
    realm: "business",
    token,
    now: () => "2026-06-24T00:00:00Z",
    chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
    action: async (name) => ({ ok: true, detail: name }),
  };
}

describe("isAuthorized", () => {
  it("query token match → true", () => {
    expect(isAuthorized({ token: "testtoken" }, undefined, "testtoken")).toBe(true);
  });
  it("cookie token match, no query token → true", () => {
    expect(isAuthorized({}, { janus_token: "testtoken" }, "testtoken")).toBe(true);
  });
  it("neither present → false", () => {
    expect(isAuthorized({}, undefined, "testtoken")).toBe(false);
  });
  it("wrong query token, no cookie → false", () => {
    expect(isAuthorized({ token: "wrong" }, undefined, "testtoken")).toBe(false);
  });
});

describe("handlePanelRequest — cookie auth", () => {
  it("GET / with valid query token → Set-Cookie janus_token, HttpOnly, SameSite=Strict", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/", query: { token: "testtoken" } };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(200);
      expect(res.setCookie).toBeDefined();
      expect(res.setCookie).toContain("janus_token=testtoken");
      expect(res.setCookie).toContain("HttpOnly");
      expect(res.setCookie).toContain("SameSite=Strict");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("GET /api/state with cookie only → 200", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = {
        method: "GET",
        path: "/api/state",
        query: {},
        cookies: { janus_token: "testtoken" },
      };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(200);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("wrong cookie, no query token → 403", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = {
        method: "GET",
        path: "/api/state",
        query: {},
        cookies: { janus_token: "wrong" },
      };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("panel HTTP server — cookie auth integration", () => {
  const handles: PanelServerHandle[] = [];
  const roots: string[] = [];

  afterEach(async () => {
    for (const h of handles) { try { await h.close(); } catch { /* ignore */ } }
    handles.length = 0;
    for (const r of roots) { try { rmSync(r, { recursive: true, force: true }); } catch { /* ignore */ } }
    roots.length = 0;
  });

  function get(url: string, headers: http.OutgoingHttpHeaders = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
      const req = http.get(url, { headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() });
        });
      });
      req.on("error", reject);
    });
  }

  it("GET /?token=... sets a cookie header; subsequent request with that cookie authenticates", async () => {
    const dataRoot = makeScratch();
    roots.push(dataRoot);
    const token = "int-test-token";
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

    const first = await get(`http://127.0.0.1:${handle.port}/?token=${token}`);
    expect(first.status).toBe(200);
    const setCookie = first.headers["set-cookie"];
    expect(setCookie).toBeDefined();
    const cookieHeaderValue = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(cookieHeaderValue).toContain(`janus_token=${token}`);
    expect(cookieHeaderValue).toContain("HttpOnly");

    const second = await get(`http://127.0.0.1:${handle.port}/api/state`, { cookie: `janus_token=${token}` });
    expect(second.status).toBe(200);
  });
});
