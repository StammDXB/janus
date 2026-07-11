import { describe, it, expect } from "vitest";
import { FakeAgentPort } from "../src/kernel/agent/adapters/fake-agent.js";
import type { AgentEvent, AgentTurnResult } from "../src/kernel/agent/port.js";

describe("AgentPort contract + FakeAgentPort", () => {
  const events: AgentEvent[] = [
    { kind: "session-start", sessionId: "sess-1", model: "claude-sonnet-5" },
    { kind: "text-delta", text: "hi" },
    { kind: "turn-done", stopReason: "end_turn", numTurns: 1 },
  ];
  const result: AgentTurnResult = {
    text: "hi",
    stopReason: "end_turn",
    sessionId: "sess-1",
    numTurns: 1,
    permissionDenialCount: 0,
  };

  it("yields scripted events in order and resolves done to the scripted result", async () => {
    const port = new FakeAgentPort({ events, result });
    const handle = await port.startTurn({
      prompt: "hello",
      task: "task",
      realm: "business",
      cwd: "/tmp/w",
    });

    const seen: AgentEvent[] = [];
    for await (const ev of handle.events) {
      seen.push(ev);
    }

    expect(seen).toEqual(events);
    await expect(handle.done).resolves.toEqual(result);
  });

  it("interrupt() short-circuits remaining events with turn-done{stopReason:'interrupted'}", async () => {
    const port = new FakeAgentPort({ events, result });
    const handle = await port.startTurn({
      prompt: "hello",
      task: "task",
      realm: "business",
      cwd: "/tmp/w",
    });

    const seen: AgentEvent[] = [];
    const iterator = handle.events[Symbol.asyncIterator]();

    const first = await iterator.next();
    expect(first.done).toBe(false);
    if (!first.done) seen.push(first.value);

    await handle.interrupt();

    let next = await iterator.next();
    while (!next.done) {
      seen.push(next.value);
      next = await iterator.next();
    }

    expect(seen[seen.length - 1]).toEqual({
      kind: "turn-done",
      stopReason: "interrupted",
      numTurns: expect.any(Number),
    });

    const resolved = await handle.done;
    expect(resolved.stopReason).toBe("interrupted");
  });
});
