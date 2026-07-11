// engine/test/panel-chat-persistence.test.ts — TDD: written before wiring chat-store into the panel.
// Covers: chat survives refresh (GET /api/chat), daemon restart (new controller,
// same dataRoot), new-chat, reopen, and hydration cap of 40 messages.
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { startPanelServer, type PanelServerHandle } from "../src/kernel/panel/server.js";
import { generatePanelToken } from "../src/kernel/panel/server-core.js";
import { makePanelChat } from "../src/kernel/panel/chat-binding.js";
import { appendTurn, createThread } from "../src/kernel/chat-store.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import type { CompleteRequest, LLMPort } from "../src/kernel/model/port.js";

const token = generatePanelToken("test-seed-chat-persist");
const NOW = "2026-07-11T00:00:00Z";

function makeDataRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "janus-panel-chat-persist-"));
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

const fakeAction = async (name: string) => ({ ok: true, detail: name });

describe("panel chat persistence", () => {
  const handles: PanelServerHandle[] = [];
  const roots: string[] = [];

  afterEach(async () => {
    for (const h of handles) { try { await h.close(); } catch { /* ignore */ } }
    handles.length = 0;
    for (const r of roots) { try { rmSync(r, { recursive: true, force: true }); } catch { /* ignore */ } }
    roots.length = 0;
  });

  it("1: chat survives a GET refresh — GET /api/chat returns the turn just sent", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const chatApi = makePanelChat(dataRoot, "business", new FakeAdapter("pong"));
    const handle = await startPanelServer({
      dataRoot, realm: "business", port: 0, token,
      chat: chatApi.send, chatApi, action: fakeAction, now: () => NOW,
    });
    handles.push(handle);
    const base = `http://127.0.0.1:${handle.port}`;

    await postJson(`${base}/api/chat?token=${token}`, { message: "ping" });
    const r = await fetchJson(`${base}/api/chat?token=${token}`);

    expect(r.status).toBe(200);
    const body = r.body as { threadId: string; messages: { content: string }[] };
    expect(body.messages.map((m) => m.content)).toEqual(["ping", "pong"]);
    expect(typeof body.threadId).toBe("string");
  });

  it("2: chat survives a daemon restart — brand-new controller + server, same dataRoot", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);

    const chatApi1 = makePanelChat(dataRoot, "business", new FakeAdapter("pong"));
    const h1 = await startPanelServer({
      dataRoot, realm: "business", port: 0, token,
      chat: chatApi1.send, chatApi: chatApi1, action: fakeAction, now: () => NOW,
    });
    const base1 = `http://127.0.0.1:${h1.port}`;
    await postJson(`${base1}/api/chat?token=${token}`, { message: "ping" });
    await h1.close();

    // Simulate a daemon restart: a fresh chatApi + fresh server, SAME dataRoot.
    const chatApi2 = makePanelChat(dataRoot, "business", new FakeAdapter("pong"));
    const h2 = await startPanelServer({
      dataRoot, realm: "business", port: 0, token,
      chat: chatApi2.send, chatApi: chatApi2, action: fakeAction, now: () => NOW,
    });
    handles.push(h2);
    const base2 = `http://127.0.0.1:${h2.port}`;

    const r2 = await fetchJson(`${base2}/api/chat?token=${token}`);
    const body2 = r2.body as { messages: unknown[] };
    expect(body2.messages.length).toBe(2); // survived restart
  });

  it("3: POST /api/chat/new clears the active thread and returns a fresh threadId", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const chatApi = makePanelChat(dataRoot, "business", new FakeAdapter("pong"));
    const handle = await startPanelServer({
      dataRoot, realm: "business", port: 0, token,
      chat: chatApi.send, chatApi, action: fakeAction, now: () => NOW,
    });
    handles.push(handle);
    const base = `http://127.0.0.1:${handle.port}`;

    const first = (await postJson(`${base}/api/chat?token=${token}`, { message: "ping" })).body as { threadId: string };
    const created = await postJson(`${base}/api/chat/new?token=${token}`, {});
    expect(created.status).toBe(200);
    const newThreadId = (created.body as { threadId: string }).threadId;
    expect(newThreadId).not.toBe(first.threadId);

    const active = await fetchJson(`${base}/api/chat?token=${token}`);
    const activeBody = active.body as { threadId: string; messages: unknown[] };
    expect(activeBody.threadId).toBe(newThreadId);
    expect(activeBody.messages).toEqual([]);
  });

  it("4: GET /api/chat/threads lists both threads newest-first; POST /api/chat/open reopens the old one", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const chatApi = makePanelChat(dataRoot, "business", new FakeAdapter("pong"));
    const handle = await startPanelServer({
      dataRoot, realm: "business", port: 0, token,
      chat: chatApi.send, chatApi, action: fakeAction, now: () => NOW,
    });
    handles.push(handle);
    const base = `http://127.0.0.1:${handle.port}`;

    const first = (await postJson(`${base}/api/chat?token=${token}`, { message: "ping" })).body as { threadId: string };
    await postJson(`${base}/api/chat/new?token=${token}`, {});
    await postJson(`${base}/api/chat?token=${token}`, { message: "second thread message" });

    const threadsRes = await fetchJson(`${base}/api/chat/threads?token=${token}`);
    const threads = (threadsRes.body as { threads: { id: string }[] }).threads;
    expect(threads.length).toBe(2);
    expect(threads[0].id).not.toBe(first.threadId); // newest first

    const reopened = await postJson(`${base}/api/chat/open?token=${token}`, { id: first.threadId });
    expect(reopened.status).toBe(200);
    const reopenedBody = reopened.body as { threadId: string; messages: { content: string }[] };
    expect(reopenedBody.threadId).toBe(first.threadId);
    expect(reopenedBody.messages.map((m) => m.content)).toEqual(["ping", "pong"]);

    // The active pointer now points back at the reopened thread.
    const active = await fetchJson(`${base}/api/chat?token=${token}`);
    expect((active.body as { threadId: string }).threadId).toBe(first.threadId);
  });

  it("5: routes 404 when ctx has no chatApi (backward-compatible ctx literals)", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const handle = await startPanelServer({
      dataRoot, realm: "business", port: 0, token,
      chat: async (msg: string) => ({ reply: `echo: ${msg}`, model: "fake" }),
      action: fakeAction, now: () => NOW,
      // no chatApi
    });
    handles.push(handle);
    const base = `http://127.0.0.1:${handle.port}`;

    expect((await fetchJson(`${base}/api/chat?token=${token}`)).status).toBe(404);
    expect((await postJson(`${base}/api/chat/new?token=${token}`, {})).status).toBe(404);
    expect((await fetchJson(`${base}/api/chat/threads?token=${token}`)).status).toBe(404);
    expect((await postJson(`${base}/api/chat/open?token=${token}`, { id: "t-00000000-000000-abcd" })).status).toBe(404);
  });

  it("6: hydration is capped at 40 messages when reopening a long thread", async () => {
    const dataRoot = makeDataRoot();
    roots.push(dataRoot);
    const id = createThread(dataRoot, "business", NOW);
    for (let i = 0; i < 30; i++) {
      appendTurn(dataRoot, "business", id, { role: "user", content: `u${i}`, ts: NOW });
      appendTurn(dataRoot, "business", id, { role: "assistant", content: `a${i}`, ts: NOW }); // 60 lines total
    }

    const captured: CompleteRequest[] = [];
    const spyLlm: LLMPort = {
      complete: async (req) => {
        captured.push({ ...req, messages: [...req.messages] });
        return { text: "reply", model: "fake" };
      },
    };
    const chatApi = makePanelChat(dataRoot, "business", spyLlm);
    const opened = chatApi.openThread(id);
    expect(opened.messages.length).toBe(60); // the full thread is returned for display

    await chatApi.send("one more", NOW);
    const sentMessages = captured[0].messages;
    // 40 hydrated (cap) + 1 new user turn this send() appends locally = 41
    expect(sentMessages.length).toBeLessThanOrEqual(41);
    expect(sentMessages.length).toBeGreaterThan(2);
  });
});
