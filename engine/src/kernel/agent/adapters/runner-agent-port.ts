// engine/src/kernel/agent/adapters/runner-agent-port.ts
//
// Production AgentPort: spawns a detached session-runner process (D2) per
// turn and speaks the ndjson IPC protocol over its stdio. This file owns
// spawning + parsing only. Most governance is enforced elsewhere: the realm
// wall and pre-flight killswitch/budget checks live in makeGovernedAgentPort
// (wraps this port, runs BEFORE startTurn is called); per-tool-call
// governance runs inside the runner itself via decideToolUse (D4), because
// that decision executes in-process there, not across the IPC boundary.
// The one exception is the scoped-workdir guard (D7, validateWorkDir): it
// must run here, synchronously before the spec is written/spawned, since
// this is the only place turnArgs.cwd is available before it becomes the
// sandbox's allowWrite root inside the runner subprocess.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { repoRoot } from "../../../config/paths.js";
import { validateWorkDir } from "../../control/agent-guard.js";
import { PersonalRealmCloudWallError } from "../../model/realm-guard.js";
import { loadModelPolicy } from "../../model/policy.js";
import { resolveModel } from "../../model/router.js";
import type { AgentEvent, AgentPort, AgentTurnArgs, AgentTurnHandle, AgentTurnResult } from "../port.js";
import type { AgentRunnerSpec, RunnerKeychainSpec } from "../runner-spec.js";

export const DEFAULT_MAX_TURNS = 50;
export const DEFAULT_MAX_BUDGET_USD = 5;

export interface RunnerAgentPortArgs {
  dataRoot: string;
  jobId: string;
  engineModule?: string;
  keychain: RunnerKeychainSpec;
}

interface RunnerLine {
  ev?: AgentEvent;
  done?: AgentTurnResult;
}

/** Sibling module path (agent/<name><ext>), matching runner.ts's own file
 *  extension — ".ts" under tsx (dev/test), ".js" once compiled (prod). */
function siblingAgentModule(here: string, name: string): string {
  const ext = extname(here);
  return join(dirname(here), "..", `${name}${ext}`);
}

function buildSpawnArgs(runnerScript: string, specPath: string): string[] {
  return extname(runnerScript) === ".ts"
    ? ["--import", "tsx", runnerScript, specPath]
    : [runnerScript, specPath];
}

function buildSpec(args: RunnerAgentPortArgs, turnArgs: AgentTurnArgs, model: string): AgentRunnerSpec {
  const here = fileURLToPath(import.meta.url);
  return {
    jobId: args.jobId,
    model,
    cwd: turnArgs.cwd,
    writableRoots: turnArgs.writableRoots ?? [],
    dataRoot: args.dataRoot,
    realm: turnArgs.realm,
    task: turnArgs.task,
    prompt: turnArgs.prompt,
    system: turnArgs.system,
    resumeSessionId: turnArgs.resumeSessionId,
    maxTurns: turnArgs.maxTurns ?? DEFAULT_MAX_TURNS,
    maxBudgetUsd: DEFAULT_MAX_BUDGET_USD,
    engineModule: args.engineModule ?? siblingAgentModule(here, "sdk-engine"),
    keychain: args.keychain,
    mode: turnArgs.mode,
  };
}

/** Wires the child's stdout ndjson lines onto an AsyncIterable<AgentEvent>
 *  plus a `done` promise, and its exit/error into a done-rejection when the
 *  process dies before ever emitting a done line. */
function wireHandle(child: ReturnType<typeof spawn>): Pick<AgentTurnHandle, "events" | "done"> {
  const eventQueue: AgentEvent[] = [];
  const queueWaiters: Array<() => void> = [];
  let doneSettled = false;
  let processEnded = false;

  let resolveDone!: (r: AgentTurnResult) => void;
  let rejectDone!: (e: Error) => void;
  const done = new Promise<AgentTurnResult>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const wake = (): void => {
    const waiter = queueWaiters.shift();
    if (waiter) waiter();
  };

  const rl = createInterface({ input: child.stdout! });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let parsed: RunnerLine;
    try {
      parsed = JSON.parse(line) as RunnerLine;
    } catch {
      return;
    }
    if (parsed.ev) {
      eventQueue.push(parsed.ev);
      wake();
    } else if (parsed.done) {
      doneSettled = true;
      resolveDone(parsed.done);
      wake();
    }
  });

  child.on("exit", (code) => {
    processEnded = true;
    if (!doneSettled) rejectDone(new Error(`agent runner exited (code ${code}) before emitting a done result`));
    wake();
  });
  child.on("error", (err) => {
    processEnded = true;
    if (!doneSettled) rejectDone(err);
    wake();
  });

  async function* generate(): AsyncGenerator<AgentEvent> {
    for (;;) {
      if (eventQueue.length > 0) {
        yield eventQueue.shift()!;
        continue;
      }
      if (doneSettled || processEnded) return;
      await new Promise<void>((resolve) => queueWaiters.push(resolve));
    }
  }

  return { events: { [Symbol.asyncIterator]: () => generate() }, done };
}

export class RunnerAgentPort implements AgentPort {
  constructor(private readonly args: RunnerAgentPortArgs) {}

  async startTurn(turnArgs: AgentTurnArgs): Promise<AgentTurnHandle> {
    // Realm wall, fail-closed at the port itself (MIN-3 defense-in-depth):
    // agent sessions transit cloud, so the personal realm is refused here even
    // if this port is ever constructed without makeGovernedAgentPort's wall.
    if (turnArgs.realm === "personal") {
      throw new PersonalRealmCloudWallError();
    }

    validateWorkDir(turnArgs.cwd);

    const policy = loadModelPolicy(this.args.dataRoot);
    const resolved = resolveModel(policy, turnArgs.task, { envOverride: process.env.JANUS_MODEL });

    const specDir = mkdtempSync(join(tmpdir(), "janus-agent-spec-"));
    const specPath = join(specDir, "spec.json");
    writeFileSync(specPath, JSON.stringify(buildSpec(this.args, turnArgs, resolved.model)));

    const here = fileURLToPath(import.meta.url);
    const runnerScript = siblingAgentModule(here, "runner");
    const child = spawn(process.execPath, buildSpawnArgs(runnerScript, specPath), {
      cwd: join(repoRoot(), "engine"),
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const { events, done } = wireHandle(child);
    const cleanup = (): void => rmSync(specDir, { recursive: true, force: true });

    return {
      events,
      done: done.finally(cleanup),
      async interrupt(): Promise<void> {
        child.stdin?.write(`${JSON.stringify({ cmd: "interrupt" })}\n`);
      },
      kill(): void {
        if (!child.pid) return;
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
        }
      },
    };
  }
}
