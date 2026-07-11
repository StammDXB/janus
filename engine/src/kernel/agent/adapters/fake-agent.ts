import type {
  AgentEvent,
  AgentPort,
  AgentTurnArgs,
  AgentTurnHandle,
  AgentTurnResult,
} from "../port.js";

export interface FakeAgentScript {
  events: AgentEvent[];
  result: AgentTurnResult;
}

/**
 * Deterministic AgentPort test double. Yields a scripted sequence of
 * AgentEvents and resolves `done` to a scripted AgentTurnResult.
 * `interrupt()`/`kill()` short-circuit any remaining scripted events and
 * emit a synthetic `turn-done{stopReason:"interrupted"}` in their place.
 */
export class FakeAgentPort implements AgentPort {
  constructor(private readonly script: FakeAgentScript) {}

  async startTurn(_args: AgentTurnArgs): Promise<AgentTurnHandle> {
    let stopped = false;
    let resolveDone!: (result: AgentTurnResult) => void;
    const done = new Promise<AgentTurnResult>((resolve) => {
      resolveDone = resolve;
    });

    const scriptedEvents = this.script.events;
    const scriptedResult = this.script.result;

    const generate = async function* (): AsyncGenerator<AgentEvent> {
      let lastNumTurns = 0;
      for (const event of scriptedEvents) {
        if (stopped) break;
        if (event.kind === "turn-done") lastNumTurns = event.numTurns;
        yield event;
      }
      if (stopped) {
        yield { kind: "turn-done", stopReason: "interrupted", numTurns: lastNumTurns };
        resolveDone({ ...scriptedResult, stopReason: "interrupted" });
      } else {
        resolveDone(scriptedResult);
      }
    };

    return {
      events: { [Symbol.asyncIterator]: () => generate() },
      async interrupt(): Promise<void> {
        stopped = true;
      },
      kill(): void {
        stopped = true;
      },
      done,
    };
  }
}
