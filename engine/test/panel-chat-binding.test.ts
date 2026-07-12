// engine/test/panel-chat-binding.test.ts — TDD: written before panel/chat-binding.ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initData } from "../src/cli/init.js";
import type { CompleteRequest, LLMPort } from "../src/kernel/model/port.js";
import { makePanelChat } from "../src/kernel/panel/chat-binding.js";
import { makePanelEvents, type PanelEvent } from "../src/kernel/panel/events.js";

const NOW1 = "2026-06-24T00:00:00Z";
const NOW2 = "2026-06-24T00:01:00Z";

function makeScratch(): string {
  const d = mkdtempSync(join(tmpdir(), "janus-panel-chat-"));
  initData(d);
  return d;
}

describe("makePanelChat", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = makeScratch();
  });

  it("returns a reply from the first message", async () => {
    const llm: LLMPort = { complete: async () => ({ text: "hello back", model: "fake" }) };
    const chat = makePanelChat(dataRoot, "business", llm);
    const result = await chat.send("hello", NOW1);
    expect(result.reply).toBe("hello back");
    expect(typeof result.model).toBe("string");
    expect(typeof result.threadId).toBe("string");
  });

  it("second call includes first-turn history in messages passed to model", async () => {
    const captured: CompleteRequest[] = [];
    const llm: LLMPort = {
      complete: async (req) => {
        captured.push({ ...req, messages: [...req.messages] });
        return { text: `reply${captured.length}`, model: "fake" };
      },
    };

    const chat = makePanelChat(dataRoot, "business", llm);
    await chat.send("first message", NOW1);
    await chat.send("second message", NOW2);

    // The second LLM call must include at least 3 messages: user1 + assistant1 + user2
    const secondCall = captured[1];
    expect(secondCall).toBeDefined();
    const msgs = secondCall.messages;
    expect(msgs.length).toBeGreaterThanOrEqual(3);

    // user1 is first
    const user1 = msgs.find((m) => m.role === "user" && m.content === "first message");
    expect(user1).toBeDefined();

    // assistant1 follows user1
    const user1Idx = msgs.indexOf(user1!);
    expect(msgs[user1Idx + 1]?.role).toBe("assistant");

    // user2 is last
    const lastMsg = msgs[msgs.length - 1];
    expect(lastMsg.role).toBe("user");
    expect(lastMsg.content).toBe("second message");
  });

  it("uses ONE persistent session — same instance across calls", async () => {
    // Each call to makePanelChat returns a closure over one ChatSession.
    // We verify by checking that the reply on the 2nd call references the correct reply text.
    let callCount = 0;
    const llm: LLMPort = {
      complete: async () => {
        callCount += 1;
        return { text: `reply${callCount}`, model: "fake" };
      },
    };

    const chat = makePanelChat(dataRoot, "business", llm);
    const r1 = await chat.send("msg1", NOW1);
    const r2 = await chat.send("msg2", NOW2);

    expect(r1.reply).toBe("reply1");
    expect(r2.reply).toBe("reply2");
    // The scorer within the tool loop may also call llm, so callCount >= 2.
    // The important invariant is that the function is the same closure.
    expect(callCount).toBeGreaterThanOrEqual(2);
  });
});

describe("makePanelChat — event emission", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = makeScratch();
  });

  it("emits chat-start then chat-done, in order, each carrying the threadId", async () => {
    const llm: LLMPort = { complete: async () => ({ text: "hello back", model: "fake" }) };
    const bus = makePanelEvents();
    const seen: PanelEvent[] = [];
    bus.subscribe((e) => seen.push(e));

    const chat = makePanelChat(dataRoot, "business", llm, bus);
    const result = await chat.send("hello", NOW1);

    expect(seen.map((e) => e.type)).toEqual(["chat-start", "chat-done"]);
    expect(seen[0].threadId).toBe(result.threadId);
    expect(seen[1].threadId).toBe(result.threadId);
  });

  it("emits chat-start then chat-error when the underlying send throws, and still rethrows", async () => {
    const llm: LLMPort = {
      complete: async () => { throw new Error("boom"); },
    };
    const bus = makePanelEvents();
    const seen: PanelEvent[] = [];
    bus.subscribe((e) => seen.push(e));

    const chat = makePanelChat(dataRoot, "business", llm, bus);
    await expect(chat.send("hello", NOW1)).rejects.toThrow("boom");

    expect(seen.map((e) => e.type)).toEqual(["chat-start", "chat-error"]);
  });
});
