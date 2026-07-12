// engine/test/panel-events.test.ts — TDD: written before panel/events.ts exists
import { describe, it, expect } from "vitest";
import { makePanelEvents, type PanelEvent } from "../src/kernel/panel/events.js";

describe("makePanelEvents", () => {
  it("subscriber receives emitted event; unsubscribe stops delivery", () => {
    const bus = makePanelEvents();
    const seen: PanelEvent[] = [];
    const un = bus.subscribe((e) => seen.push(e));
    bus.emit({ type: "chat-start", ts: "2026-07-12T00:00:00Z" });
    un();
    bus.emit({ type: "chat-done", ts: "2026-07-12T00:00:01Z" });
    expect(seen.map((e) => e.type)).toEqual(["chat-start"]);
  });

  it("supports multiple independent subscribers", () => {
    const bus = makePanelEvents();
    const a: PanelEvent[] = [];
    const b: PanelEvent[] = [];
    bus.subscribe((e) => a.push(e));
    const unB = bus.subscribe((e) => b.push(e));
    bus.emit({ type: "chat-tool", ts: "t1", tool: "corpus_search" });
    unB();
    bus.emit({ type: "chat-error", ts: "t2", detail: "boom" });
    expect(a.map((e) => e.type)).toEqual(["chat-tool", "chat-error"]);
    expect(b.map((e) => e.type)).toEqual(["chat-tool"]);
  });
});
