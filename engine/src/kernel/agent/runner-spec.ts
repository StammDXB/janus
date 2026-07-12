// engine/src/kernel/agent/runner-spec.ts
//
// The parent-controlled spec file contract (D2) and the ndjson IPC command
// shape. Never model-supplied: written by RunnerAgentPort, read once by
// runner.ts via argv[2]. engineModule defaults to the real sdk-engine.ts;
// tests point it at a fixture under test/fixtures/agent-engines/.
import type { TaskClass } from "../model/port.js";
import type { Realm } from "../realm.js";
import type { AgentEvent, AgentTurnResult } from "./port.js";

export type RunnerKeychainSpec = "mac" | { file: string };

export interface AgentRunnerSpec {
  jobId: string;
  model: string;
  cwd: string;
  writableRoots: string[];
  dataRoot: string;
  realm: Realm;
  task: TaskClass;
  prompt: string;
  system?: string;
  resumeSessionId?: string;
  maxTurns: number;
  maxBudgetUsd: number;
  engineModule: string;
  keychain: RunnerKeychainSpec;
  // Additive (Delta-2, T7): threaded into the guard ctx so the self-repair
  // agent session can reference the engine repo path in Bash. Absent/"default"
  // is unchanged behavior everywhere else.
  mode?: "default" | "engine-repair";
}

// Parent -> runner, over stdin, one JSON object per line.
export type RunnerCommand = { cmd: "interrupt" };

export type EmitFn = (event: AgentEvent) => void;
export type OnCommandFn = (handler: (cmd: RunnerCommand) => void) => void;

// The engine seam (D2): every engine module (the real sdk-engine.ts, or a
// test fixture) exports exactly this. The runner never knows which it got.
export interface AgentEngineModule {
  run(spec: AgentRunnerSpec, emit: EmitFn, onCommand: OnCommandFn): Promise<AgentTurnResult>;
}
