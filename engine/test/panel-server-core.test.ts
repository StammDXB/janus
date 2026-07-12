import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import {
  generatePanelToken,
  handlePanelRequest,
  type PanelServerCtx,
  type PanelRequest,
} from "../src/kernel/panel/server-core.js";
import { layoutPath } from "../src/kernel/panel/layout.js";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-server-core-"));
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

describe("handlePanelRequest — token auth", () => {
  it("1: wrong token on GET / → 403 forbidden", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/", query: { token: "wrong" } };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
      expect(res.body).toContain("forbidden");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("2: missing token on GET /api/state → 403", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/api/state", query: {} };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("3: wrong token on POST /api/action → 403", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = {
        method: "POST",
        path: "/api/action",
        query: { token: "bad" },
        body: { name: "pause", args: {} },
      };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("handlePanelRequest — routes", () => {
  it("4: valid token GET /api/state → 200 + JSON with killswitch + budget keys", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/api/state", query: { token: "testtoken" } };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(200);
      const body = JSON.parse(res.body) as Record<string, unknown>;
      expect(body).toHaveProperty("killswitch");
      expect(body).toHaveProperty("budget");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("5: POST /api/action calls ctx.action and returns JSON with ok:true", async () => {
    const d = makeScratch();
    try {
      const actionSpy = vi.fn(async (_name: string) => ({ ok: true, detail: "called" }));
      const ctx: PanelServerCtx = { ...fakeCtx(d), action: actionSpy };
      const req: PanelRequest = {
        method: "POST",
        path: "/api/action",
        query: { token: "testtoken" },
        body: { name: "pause", args: {} },
      };
      const res = await handlePanelRequest(req, ctx);
      expect(res.status).toBe(200);
      expect(actionSpy).toHaveBeenCalled();
      const body = JSON.parse(res.body) as { ok: boolean };
      expect(body.ok).toBe(true);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("6: POST /api/chat calls ctx.chat and returns {reply}", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = {
        method: "POST",
        path: "/api/chat",
        query: { token: "testtoken" },
        body: { message: "hello" },
      };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(200);
      const body = JSON.parse(res.body) as { reply: string };
      expect(body.reply).toBe("echo: hello");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("7: unknown path → 404", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/api/unknown", query: { token: "testtoken" } };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(404);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("8: ctx.action throws → 500 with no stack/message in body", async () => {
    const d = makeScratch();
    try {
      const ctx: PanelServerCtx = {
        ...fakeCtx(d),
        action: async () => { throw new Error("BOOM"); },
      };
      const req: PanelRequest = {
        method: "POST",
        path: "/api/action",
        query: { token: "testtoken" },
        body: { name: "crash", args: {} },
      };
      const res = await handlePanelRequest(req, ctx);
      expect(res.status).toBe(500);
      expect(res.body).toContain("internal error");
      expect(res.body).not.toContain("BOOM");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("15: GET /api/cockpit returns layout-driven html honoring the operator layout, and only it", async () => {
    const d = makeScratch();
    try {
      writeFileSync(
        layoutPath(d),
        JSON.stringify({
          version: 1,
          title: "X",
          panels: [{ type: "killswitch-state", title: "My Custom Killswitch Title" }],
        }),
      );
      const req: PanelRequest = { method: "GET", path: "/api/cockpit", query: { token: "testtoken" } };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(200);
      const html = (JSON.parse(res.body) as { html: string }).html;
      expect(html).toContain("My Custom Killswitch Title");
      expect(html).not.toContain("Proposal inbox");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("16: GET /api/cockpit body has BOTH html and strip keys (T5 truth strip swap)", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/api/cockpit", query: { token: "testtoken" } };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(200);
      const body = JSON.parse(res.body) as { html: string; strip: string };
      expect(typeof body.html).toBe("string");
      expect(typeof body.strip).toBe("string");
      expect(body.strip.length).toBeGreaterThan(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

describe("generatePanelToken", () => {
  it("9: deterministic for same seed", () => {
    expect(generatePanelToken("x")).toBe(generatePanelToken("x"));
  });

  it("10: differs across seeds", () => {
    expect(generatePanelToken("a")).not.toBe(generatePanelToken("b"));
  });
});

describe("handlePanelRequest — favicon exemption", () => {
  it("11: GET /favicon.ico (no token) → 204 no-content", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/favicon.ico", query: {} };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(204);
      expect(res.contentType).toBe("image/x-icon");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("12: favicon exemption does NOT leak to GET / (no token → 403)", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/", query: {} };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("13: favicon exemption does NOT leak to /api/state (no token → 403)", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = { method: "GET", path: "/api/state", query: {} };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("14: favicon exemption does NOT leak to /api/action (no token → 403)", async () => {
    const d = makeScratch();
    try {
      const req: PanelRequest = {
        method: "POST",
        path: "/api/action",
        query: {},
        body: { name: "pause", args: {} },
      };
      const res = await handlePanelRequest(req, fakeCtx(d));
      expect(res.status).toBe(403);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
