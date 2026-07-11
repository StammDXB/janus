// engine/test/chat.test.ts — TDD: written before chat.ts implementation
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import { FakeAdapter } from "../src/kernel/model/adapters/fake.js";
import { StubScorer } from "../src/kernel/memory/scorer.js";
import { rememberMemory } from "../src/kernel/memory/remember.js";
import { ChatSession } from "../src/kernel/chat.js";
import type { CompleteRequest } from "../src/kernel/model/port.js";

const NOW = "2026-06-22T12:00:00Z";
const NOW2 = "2026-06-22T12:01:00Z";

describe("ChatSession", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = mkdtempSync(join(tmpdir(), "janus-chat-"));
    initData(dataRoot);
  });

  // ── history growth ─────────────────────────────────────────────────────

  it("send() returns the reply and history grows by 2 per turn", async () => {
    const llm = new FakeAdapter("pong");
    const session = new ChatSession({ dataRoot, realm: "business", llm });

    expect(session.getHistory()).toHaveLength(0);

    const r1 = await session.send("ping", NOW);
    expect(r1.reply).toBe("pong");
    expect(session.getHistory()).toHaveLength(2); // user + assistant

    const r2 = await session.send("ping again", NOW2);
    expect(r2.reply).toBe("pong");
    expect(session.getHistory()).toHaveLength(4); // two turns
  });

  // ── system prompt content ──────────────────────────────────────────────

  it("system prompt passed to model contains constitution and identity", async () => {
    let capturedSystem = "";
    const spy = {
      complete: async (r: CompleteRequest) => {
        capturedSystem = r.system;
        return { text: "ok", model: "fake" };
      },
    };
    const session = new ChatSession({ dataRoot, realm: "business", llm: spy });
    await session.send("hello", NOW);

    expect(capturedSystem).toContain("NON-NEGOTIABLE"); // constitution
    expect(capturedSystem).toContain("Janus");          // identity
  });

  // ── memory in system prompt ────────────────────────────────────────────

  it("system prompt includes relevant memory written to the session realm", async () => {
    const scorer = new StubScorer(8);
    await rememberMemory({
      dataRoot,
      realm: "business",
      body: "Acme Corp renews in Q3 2026",
      mtype: "semantic",
      provenance: "user",
      now: NOW,
      scorer,
    });

    let capturedSystem = "";
    const spy = {
      complete: async (r: CompleteRequest) => {
        capturedSystem = r.system;
        return { text: "ok", model: "fake" };
      },
    };
    const session = new ChatSession({ dataRoot, realm: "business", llm: spy });
    await session.send("When does Acme renew?", NOW);

    expect(capturedSystem).toContain("Acme");
  });

  // ── realm wall ────────────────────────────────────────────────────────

  it("personal memory is NOT surfaced when session realm is business", async () => {
    const scorer = new StubScorer(8);
    await rememberMemory({
      dataRoot,
      realm: "personal",
      body: "Vet appointment for the dogs on Friday",
      mtype: "semantic",
      provenance: "user",
      now: NOW,
      scorer,
    });

    let capturedSystem = "";
    const spy = {
      complete: async (r: CompleteRequest) => {
        capturedSystem = r.system;
        return { text: "ok", model: "fake" };
      },
    };
    const session = new ChatSession({ dataRoot, realm: "business", llm: spy });
    await session.send("dogs vet", NOW);

    expect(capturedSystem).not.toContain("dogs");
  });

  // ── setRealm validation ────────────────────────────────────────────────

  it("setRealm rejects 'shared' with an error", () => {
    const session = new ChatSession({ dataRoot, realm: "business", llm: new FakeAdapter("ok") });
    expect(() => session.setRealm("shared")).toThrow(/shared/i);
  });

  it("setRealm accepts 'personal' and updates getRealm()", () => {
    const session = new ChatSession({ dataRoot, realm: "business", llm: new FakeAdapter("ok") });
    session.setRealm("personal");
    expect(session.getRealm()).toBe("personal");
  });

  // ── clearHistory ──────────────────────────────────────────────────────

  it("clearHistory resets the conversation", async () => {
    const session = new ChatSession({ dataRoot, realm: "business", llm: new FakeAdapter("hi") });
    await session.send("hello", NOW);
    expect(session.getHistory()).toHaveLength(2);
    session.clearHistory();
    expect(session.getHistory()).toHaveLength(0);
  });

  // ── multi-turn history forwarded to model ─────────────────────────────

  it("passes full history to the model on each turn", async () => {
    const captured: CompleteRequest[] = [];
    const spy = {
      complete: async (r: CompleteRequest) => {
        captured.push({ ...r, messages: [...r.messages] });
        return { text: `reply${captured.length}`, model: "fake" };
      },
    };
    const session = new ChatSession({ dataRoot, realm: "business", llm: spy });
    await session.send("first", NOW);
    await session.send("second", NOW2);

    // Second call should include 3 messages: user1 + assistant1 + user2
    expect(captured[1].messages).toHaveLength(3);
    expect(captured[1].messages[0].role).toBe("user");
    expect(captured[1].messages[0].content).toBe("first");
    expect(captured[1].messages[1].role).toBe("assistant");
    expect(captured[1].messages[2].role).toBe("user");
    expect(captured[1].messages[2].content).toBe("second");
  });

  // ── initialHistory (reopen-thread hydration) ───────────────────────────

  it("initialHistory seeds history and is included in the first send()", async () => {
    const captured: CompleteRequest[] = [];
    const spy = {
      complete: async (r: CompleteRequest) => {
        captured.push({ ...r, messages: [...r.messages] });
        return { text: "pong", model: "fake" };
      },
    };
    const session = new ChatSession({
      dataRoot,
      realm: "business",
      llm: spy,
      initialHistory: [
        { role: "user", content: "old question" },
        { role: "assistant", content: "old answer" },
      ],
    });

    expect(session.getHistory()).toHaveLength(2); // hydrated before any send()

    await session.send("new question", NOW);

    expect(captured[0].messages[0]).toEqual({ role: "user", content: "old question" });
    expect(captured[0].messages[1]).toEqual({ role: "assistant", content: "old answer" });
    expect(captured[0].messages[2]).toEqual({ role: "user", content: "new question" });
    expect(session.getHistory()).toHaveLength(4);
  });

  // ── onTurn hook (per-turn side effect, consumed by memory writes) ──────

  it("onTurn is awaited with {user, assistant, now} after history updates, before send() returns", async () => {
    const llm = new FakeAdapter("pong");
    const calls: { user: string; assistant: string; now: string }[] = [];
    const session = new ChatSession({
      dataRoot,
      realm: "business",
      llm,
      onTurn: async (t) => { calls.push(t); },
    });

    await session.send("hi", NOW);

    expect(calls).toEqual([{ user: "hi", assistant: "pong", now: NOW }]);
  });

  it("onTurn is optional — send() works fine when it is omitted", async () => {
    const session = new ChatSession({ dataRoot, realm: "business", llm: new FakeAdapter("pong") });
    await expect(session.send("hi", NOW)).resolves.toEqual({ reply: "pong", model: "fake" });
  });

  // ── task class on the wire (T7) ────────────────────────────────────────

  it("puts task:\"chat\" on the completion request", async () => {
    const fake = new FakeAdapter("pong");
    const session = new ChatSession({ dataRoot, realm: "business", llm: fake });
    await session.send("hi", NOW);
    expect(fake.lastRequest?.task).toBe("chat");
  });
});
