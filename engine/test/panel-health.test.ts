// engine/test/panel-health.test.ts
//
// T11 (§1.3): GET /api/health is an unauthenticated loopback probe — served
// before the token check, like favicon, so the boot shim / launchd / a
// terminal `curl` can confirm liveness without a token. Every OTHER path must
// stay behind the token wall (pins the existing panel-requires-token shape).
import { describe, it, expect } from "vitest";
import {
  handlePanelRequest,
  type PanelServerCtx,
  type PanelRequest,
} from "../src/kernel/panel/server-core.js";

function fakeCtx(overrides: Partial<PanelServerCtx> = {}): PanelServerCtx {
  return {
    dataRoot: "/tmp/does-not-matter",
    realm: "business",
    token: "testtoken",
    now: () => "2026-07-12T00:00:00Z",
    chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
    action: async (name) => ({ ok: true, detail: name }),
    health: () => ({ gitSha: "abc123", distHash: "def456" }),
    ...overrides,
  };
}

describe("GET /api/health", () => {
  it("responds 200 with {ok, gitSha, distHash} with NO token at all", async () => {
    const req: PanelRequest = { method: "GET", path: "/api/health", query: {} };
    const res = await handlePanelRequest(req, fakeCtx());
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true, gitSha: "abc123", distHash: "def456" });
  });

  it("does not require the token even when one is configured and wrong", async () => {
    const req: PanelRequest = { method: "GET", path: "/api/health", query: { token: "totally-wrong" } };
    const res = await handlePanelRequest(req, fakeCtx());
    expect(res.status).toBe(200);
  });

  it("every OTHER path without a token still 403s (pins panel-requires-token)", async () => {
    const ctx = fakeCtx();
    for (const path of ["/", "/api/cockpit", "/api/state", "/api/chat", "/api/action"]) {
      const req: PanelRequest = { method: "GET", path, query: {} };
      const res = await handlePanelRequest(req, ctx);
      expect(res.status, `${path} should still require a token`).toBe(403);
    }
  });
});
