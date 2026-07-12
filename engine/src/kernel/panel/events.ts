// engine/src/kernel/panel/events.ts
// Pure in-process event bus for live panel activity (D3). No I/O — server.ts
// wires this to the SSE transport; chat-binding.ts and tools/loop.ts emit
// into it. Listener storage is immutable: subscribe/unsubscribe replace the
// array, never push/splice in place.

export interface PanelEvent {
  type: "chat-start" | "chat-tool" | "chat-done" | "chat-error";
  ts: string;
  threadId?: string;
  tool?: string;
  detail?: string;
}

export interface PanelEvents {
  emit(e: PanelEvent): void;
  subscribe(fn: (e: PanelEvent) => void): () => void;
}

export function makePanelEvents(): PanelEvents {
  let listeners: ((e: PanelEvent) => void)[] = [];

  return {
    emit(e: PanelEvent): void {
      for (const fn of listeners) fn(e);
    },
    subscribe(fn: (e: PanelEvent) => void): () => void {
      listeners = [...listeners, fn];
      return () => {
        listeners = listeners.filter((l) => l !== fn);
      };
    },
  };
}
