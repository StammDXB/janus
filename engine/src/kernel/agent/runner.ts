// engine/src/kernel/agent/runner.ts
//
// The detached session-runner process (D2). Spawned by RunnerAgentPort with
// {detached:true}, making this process the leader of a fresh process group —
// the SDK's CLI child and every tool subprocess it spawns inherit that pgid,
// so a hard stop (`process.kill(-runnerPid, "SIGKILL")`) kills the whole
// tree in one syscall. This file owns ONLY process/IPC wiring; all actual
// model work happens in the dynamically-imported engine module
// (sdk-engine.ts in production, a fixture in tests) via the
// `run(spec, emit, onCommand)` seam (D2/D5/D6).
//
// IPC (ndjson): runner -> parent over stdout, one JSON object per line —
// `{"ev": AgentEvent}` per event, then exactly one `{"done": AgentTurnResult}`
// line. Parent -> runner over stdin: `{"cmd":"interrupt"}`. stderr is
// diagnostics passthrough.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { isEntrypoint } from "../../cli/is-entrypoint.js";
import type { KeychainPort } from "../control/keychain.js";
import { setLedgerKeychain } from "../control/ledger.js";
import type { AgentEvent, AgentTurnResult } from "./port.js";
import type {
  AgentEngineModule,
  AgentRunnerSpec,
  OnCommandFn,
  RunnerCommand,
  RunnerKeychainSpec,
} from "./runner-spec.js";

/**
 * Resolves the KeychainPort the runner injects into the ledger, per
 * spec.keychain. "mac" -> the real macOS Keychain (production). {file} is a
 * TEST-ONLY seam, refused unless JANUS_CONTROL_HOME is set, so a stray spec
 * asking for it can never touch a real ~/.janus (fail closed).
 */
export async function resolveRunnerKeychain(keychain: RunnerKeychainSpec): Promise<KeychainPort> {
  if (keychain === "mac") {
    const { MacKeychain } = await import("../control/keychain.js");
    return new MacKeychain();
  }
  if (!process.env.JANUS_CONTROL_HOME) {
    throw new Error("runner: file keychain is only allowed with JANUS_CONTROL_HOME set");
  }
  const { FileKeychain } = await import("../control/file-keychain.js");
  return new FileKeychain(keychain.file);
}

/** Writes one ndjson line to stdout, resolving once the write is flushed. */
function writeLine(obj: unknown): Promise<void> {
  return new Promise((resolve) => {
    process.stdout.write(`${JSON.stringify(obj)}\n`, () => resolve());
  });
}

/** Wires stdin ndjson commands to any handlers registered via the returned onCommand. */
function wireStdinCommands(): OnCommandFn {
  const handlers: Array<(cmd: RunnerCommand) => void> = [];
  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let parsed: RunnerCommand;
    try {
      parsed = JSON.parse(line) as RunnerCommand;
    } catch {
      return; // malformed command line — ignore, never crash the runner over IPC noise
    }
    for (const handler of handlers) handler(parsed);
  });
  return (handler) => handlers.push(handler);
}

async function loadEngine(engineModulePath: string): Promise<AgentEngineModule> {
  return (await import(pathToFileURL(engineModulePath).href)) as AgentEngineModule;
}

async function main(): Promise<void> {
  const specPath = process.argv[2];
  if (!specPath) {
    process.stderr.write("runner: missing spec path argv[2]\n");
    process.exit(1);
  }

  const spec = JSON.parse(readFileSync(specPath, "utf8")) as AgentRunnerSpec;
  setLedgerKeychain(await resolveRunnerKeychain(spec.keychain));

  const onCommand = wireStdinCommands();
  const emit = (event: AgentEvent): void => {
    void writeLine({ ev: event });
  };

  const engine = await loadEngine(spec.engineModule);
  const result: AgentTurnResult = await engine.run(spec, emit, onCommand);

  await writeLine({ done: result });
  process.exit(0);
}

if (isEntrypoint(import.meta.url, process.argv[1])) {
  main().catch((e: unknown) => {
    const detail = e instanceof Error ? (e.stack ?? e.message) : String(e);
    process.stderr.write(`runner: fatal: ${detail}\n`);
    process.exit(1);
  });
}
