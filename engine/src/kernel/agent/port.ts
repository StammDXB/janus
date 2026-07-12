import type { TaskClass, TokenUsage } from "../model/port.js";
import type { Realm } from "../realm.js";

export type AgentEvent =
  | { kind: "session-start"; sessionId: string; model: string }
  | { kind: "text-delta"; text: string }
  | { kind: "tool-request"; tool: string; toolUseId: string; inputSummary: string }
  | { kind: "tool-decision"; tool: string; toolUseId: string; decision: "allow" | "deny"; reason: string }
  | { kind: "tool-result"; tool: string; toolUseId: string; ok: boolean; summary: string }
  | { kind: "cost"; costUSD: number; tokens: number }
  | { kind: "turn-done"; stopReason: string; numTurns: number };

export interface AgentTurnArgs {
  prompt: string;
  system?: string;
  task: TaskClass;          // declares routing class; parent resolves model via resolveModel()
  realm: Realm;
  cwd: string;              // scoped work dir (validated, D7)
  writableRoots?: string[]; // extra sandbox allowWrite; never controlHome()/engine
  resumeSessionId?: string;
  maxTurns?: number;
  // Additive (Delta-2, T7/T9): threaded through to AgentRunnerSpec.mode so the
  // self-repair session's guard ctx scopes the engine-repo path out of the
  // bash-sensitive-token deny list. Absent/"default" is unchanged everywhere else.
  mode?: "default" | "engine-repair";
}

export interface AgentTurnResult {
  text: string;
  usage?: TokenUsage;
  costUSD?: number;
  stopReason: string;
  sessionId: string;
  numTurns: number;
  permissionDenialCount: number;
}

export interface AgentTurnHandle {
  events: AsyncIterable<AgentEvent>;
  interrupt(): Promise<void>;   // graceful: q.interrupt() via stdin cmd
  kill(): void;                 // hard: SIGKILL the runner's process group
  done: Promise<AgentTurnResult>;
}

export interface AgentPort {
  startTurn(args: AgentTurnArgs): Promise<AgentTurnHandle>;
}
