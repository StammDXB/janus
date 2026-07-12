import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { handlePanelRequest, type PanelServerCtx, type PanelRequest } from "../src/kernel/panel/server-core.js";
import { KillswitchEngagedError } from "../src/kernel/control/killswitch.js";
import { BudgetExceededError } from "../src/kernel/control/budget.js";
import { PersonalRealmCloudWallError } from "../src/kernel/model/realm-guard.js";
import type { PanelChatApi } from "../src/kernel/panel/chat-binding.js";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-chat-errors-"));
  initData(d);
  return d;
}

function fakeCtx(scratchDir: string, overrides: Partial<PanelServerCtx> = {}): PanelServerCtx {
  return {
    dataRoot: scratchDir,
    realm: "business",
    token: "testtoken",
    now: () => "2026-06-24T00:00:00Z",
    chat: async (msg) => ({ reply: `echo: ${msg}`, model: "fake" }),
    action: async (name) => ({ ok: true, detail: name }),
    ...overrides,
  };
}

function chatReq(message: string): PanelRequest {
  return {
    method: "POST",
    path: "/api/chat",
    query: { token: "testtoken" },
    body: { message },
  };
}

describe("POST /api/chat — error-surfacing contract", () => {
  it("paused → 200 {ok:false, code:'paused', human reason}", async () => {
    const d = makeScratch();
    try {
      const ctx = fakeCtx(d, {
        chat: async () => {
          throw new KillswitchEngagedError("manual pause");
        },
      });
      const res = await handlePanelRequest(chatReq("hi"), ctx);
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body) as { ok: boolean; code: string; error: string };
      expect(b.ok).toBe(false);
      expect(b.code).toBe("paused");
      expect(b.error).toContain("paused");
      expect(b.error).toContain("manual pause");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("budget exceeded → 200 {ok:false, code:'budget'}", async () => {
    const d = makeScratch();
    try {
      const ctx = fakeCtx(d, {
        chat: async () => {
          throw new BudgetExceededError("daily call cap");
        },
      });
      const res = await handlePanelRequest(chatReq("hi"), ctx);
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body) as { ok: boolean; code: string; error: string };
      expect(b.ok).toBe(false);
      expect(b.code).toBe("budget");
      expect(b.error).toContain("daily call cap");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("realm wall → 200 {ok:false, code:'realm-wall'}", async () => {
    const d = makeScratch();
    try {
      const ctx = fakeCtx(d, {
        chat: async () => {
          throw new PersonalRealmCloudWallError();
        },
      });
      const res = await handlePanelRequest(chatReq("hi"), ctx);
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body) as { ok: boolean; code: string; error: string };
      expect(b.ok).toBe(false);
      expect(b.code).toBe("realm-wall");
      expect(b.error).toContain("cloud-walled");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("generic error → 200 {ok:false, code:'model-error', error contains message}", async () => {
    const d = makeScratch();
    try {
      const ctx = fakeCtx(d, {
        chat: async () => {
          throw new Error("boom");
        },
      });
      const res = await handlePanelRequest(chatReq("hi"), ctx);
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body) as { ok: boolean; code: string; error: string };
      expect(b.ok).toBe(false);
      expect(b.code).toBe("model-error");
      expect(b.error).toContain("boom");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("empty message → 200 {ok:false, code:'bad-request'} without calling chat", async () => {
    const d = makeScratch();
    try {
      let called = false;
      const ctx = fakeCtx(d, {
        chat: async (msg) => {
          called = true;
          return { reply: `echo: ${msg}`, model: "fake" };
        },
      });
      const res = await handlePanelRequest(chatReq(""), ctx);
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body) as { ok: boolean; code: string; error: string };
      expect(b.ok).toBe(false);
      expect(b.code).toBe("bad-request");
      expect(called).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("success stays {reply, threadId} shape (ok not asserted false)", async () => {
    const d = makeScratch();
    try {
      const ctx = fakeCtx(d);
      const res = await handlePanelRequest(chatReq("hello"), ctx);
      expect(res.status).toBe(200);
      const b = JSON.parse(res.body) as { reply: string };
      expect(b.reply).toBe("echo: hello");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("success reply carries replyHtml with rendered markdown", async () => {
    const d = makeScratch();
    try {
      const ctx = fakeCtx(d, {
        chat: async (msg) => ({ reply: `**bold ${msg}**`, model: "fake" }),
      });
      const res = await handlePanelRequest(chatReq("hi"), ctx);
      const b = JSON.parse(res.body) as { replyHtml: string };
      expect(b.replyHtml).toContain("<strong>bold hi</strong>");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

function fakeChatApi(messages: { role: "user" | "assistant"; content: string; ts: string }[]): PanelChatApi {
  return {
    send: async (msg) => ({ reply: msg, model: "fake", threadId: "t-1" }),
    getActive: () => ({ threadId: "t-1", messages }),
    newThread: () => ({ threadId: "t-2" }),
    openThread: () => ({ threadId: "t-1", messages }),
    listThreads: () => [],
  };
}

describe("thread messages carry server-rendered html for assistant turns", () => {
  it("GET /api/chat: assistant messages gain html; user messages do not", async () => {
    const d = makeScratch();
    try {
      const chatApi = fakeChatApi([
        { role: "user", content: "**not bold**", ts: "2026-06-24T00:00:00Z" },
        { role: "assistant", content: "**bold**", ts: "2026-06-24T00:00:01Z" },
      ]);
      const ctx = fakeCtx(d, { chatApi });
      const res = await handlePanelRequest(
        { method: "GET", path: "/api/chat", query: { token: "testtoken" } },
        ctx,
      );
      const b = JSON.parse(res.body) as { messages: { role: string; content: string; html?: string }[] };
      expect(b.messages[0].html).toBeUndefined();
      expect(b.messages[1].html).toContain("<strong>bold</strong>");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it("POST /api/chat/open: assistant messages gain html", async () => {
    const d = makeScratch();
    try {
      const chatApi = fakeChatApi([
        { role: "assistant", content: "# Title", ts: "2026-06-24T00:00:00Z" },
      ]);
      const ctx = fakeCtx(d, { chatApi });
      const res = await handlePanelRequest(
        { method: "POST", path: "/api/chat/open", query: { token: "testtoken" }, body: { id: "t-1" } },
        ctx,
      );
      const b = JSON.parse(res.body) as { messages: { html?: string }[] };
      expect(b.messages[0].html).toContain("<h1>Title</h1>");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});
