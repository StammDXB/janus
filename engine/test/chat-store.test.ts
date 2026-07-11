// engine/test/chat-store.test.ts — TDD: written before chat-store.ts implementation
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendTurn,
  readThread,
  listThreads,
  createThread,
  activeThreadId,
  setActiveThread,
  threadPath,
} from "../src/kernel/chat-store.js";

function makeScratch(): string {
  return mkdtempSync(join(tmpdir(), "janus-chat-store-"));
}

describe("chat-store", () => {
  let dataRoot: string;

  beforeEach(() => {
    dataRoot = makeScratch();
  });

  it("append/read round trip", () => {
    const id = createThread(dataRoot, "business", "2026-07-11T00:00:00Z");
    appendTurn(dataRoot, "business", id, { role: "user", content: "hi", ts: "2026-07-11T00:00:00Z" });
    appendTurn(dataRoot, "business", id, { role: "assistant", content: "hello", ts: "2026-07-11T00:00:01Z" });

    const msgs = readThread(dataRoot, "business", id);
    expect(msgs).toEqual([
      { role: "user", content: "hi", ts: "2026-07-11T00:00:00Z" },
      { role: "assistant", content: "hello", ts: "2026-07-11T00:00:01Z" },
    ]);
  });

  it("readThread returns [] for a thread with no turns yet", () => {
    const id = createThread(dataRoot, "business", "2026-07-11T00:00:00Z");
    expect(readThread(dataRoot, "business", id)).toEqual([]);
  });

  it("listThreads orders newest-first, with preview + count", () => {
    const id1 = createThread(dataRoot, "business", "2026-07-11T00:00:00Z");
    const id2 = createThread(dataRoot, "business", "2026-07-11T00:05:00Z");
    appendTurn(dataRoot, "business", id1, { role: "user", content: "first thread question", ts: "2026-07-11T00:00:00Z" });
    appendTurn(dataRoot, "business", id1, { role: "assistant", content: "answer", ts: "2026-07-11T00:00:01Z" });
    appendTurn(dataRoot, "business", id2, { role: "user", content: "second thread question", ts: "2026-07-11T00:05:00Z" });

    const threads = listThreads(dataRoot, "business");
    expect(threads.map((t) => t.id)).toEqual([id2, id1]);
    expect(threads[0].preview).toBe("second thread question");
    expect(threads[0].count).toBe(1);
    expect(threads[1].count).toBe(2);
  });

  it("pruneThreads (run inside createThread) keeps only the newest 50", () => {
    const ids: string[] = [];
    for (let i = 0; i < 55; i++) {
      const mm = String(i).padStart(2, "0");
      const now = `2026-07-11T00:${mm}:00Z`;
      ids.push(createThread(dataRoot, "business", now));
    }
    const threads = listThreads(dataRoot, "business");
    expect(threads.length).toBe(50);
    expect(threads.some((t) => t.id === ids[0])).toBe(false); // oldest pruned
    expect(threads.some((t) => t.id === ids[54])).toBe(true); // newest kept
  });

  it("threadPath throws on a path-traversal id", () => {
    expect(() => threadPath(dataRoot, "business", "../evil")).toThrow();
  });

  it("threadPath throws on a malformed id", () => {
    expect(() => threadPath(dataRoot, "business", "t-x")).toThrow();
  });

  it("createThread writes the active pointer; setActiveThread updates it", () => {
    const id1 = createThread(dataRoot, "business", "2026-07-11T00:00:00Z");
    expect(activeThreadId(dataRoot, "business")).toBe(id1);

    const id2 = createThread(dataRoot, "business", "2026-07-11T00:01:00Z");
    expect(activeThreadId(dataRoot, "business")).toBe(id2); // latest create wins

    setActiveThread(dataRoot, "business", id1);
    expect(activeThreadId(dataRoot, "business")).toBe(id1);
  });

  it("setActiveThread throws for an invalid thread id (chokepoint holds)", () => {
    expect(() => setActiveThread(dataRoot, "business", "../evil")).toThrow();
  });

  it("activeThreadId returns null before any thread exists", () => {
    expect(activeThreadId(dataRoot, "business")).toBeNull();
  });

  it("realms are isolated: business thread id is invisible to personal listThreads", () => {
    createThread(dataRoot, "business", "2026-07-11T00:00:00Z");
    expect(listThreads(dataRoot, "personal")).toEqual([]);
    expect(activeThreadId(dataRoot, "personal")).toBeNull();
  });
});
