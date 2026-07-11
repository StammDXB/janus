// engine/src/cli/do-command.ts
//
// `janus do <task...> --cwd <dir>` — a governed, single-shot autonomous agent
// session against a scoped working directory. Business realm only; personal
// realm fails closed at the cloud wall (agent sessions transit cloud).
//
// Composition mirrors buildGuardedPort in janus.ts: RunnerAgentPort (keychain
// "mac", or an injected fake for tests) -> makeGovernedAgentPort (realm wall,
// killswitch, budget, scoped-workdir — all pre-flight, before any spawn) ->
// AgentSessionRegistry (1 concurrent, wall-clock timeout, killswitch
// watcher). Extracted to its own file (rather than growing janus.ts, already
// well past the 800-line ceiling) per the plan's size guidance.
import { randomUUID } from "node:crypto";
import type { Command } from "commander";
import { resolveDataRoot } from "../config/paths.js";
import { RunnerAgentPort } from "../kernel/agent/adapters/runner-agent-port.js";
import type { AgentPort } from "../kernel/agent/port.js";
import { AgentSessionRegistry } from "../kernel/agent/registry.js";
import { loadControlConfig } from "../kernel/control/config.js";
import { makeGovernedAgentPort } from "../kernel/control/governed-agent-port.js";
import { resolveRealm, type Realm } from "../kernel/realm.js";
import { formatCliError } from "./format-cli-error.js";

export interface DoCommandDeps {
  agentPort?: AgentPort;
}

interface DoCommandOpts {
  cwd: string;
  realm: string;
  data?: string;
}

/**
 * Composition seam, mirroring buildGuardedPort(dataRoot, realmOf, jobId, deps?)
 * next to it in janus.ts: RunnerAgentPort (or an injected fake) wrapped by
 * makeGovernedAgentPort. `realm` is accepted for signature parity with
 * buildGuardedPort — the real per-call realm always travels on
 * AgentTurnArgs.realm, which is what the realm wall actually checks.
 */
export function buildGovernedAgentPort(
  dataRoot: string,
  _realm: Realm,
  jobId: string,
  deps?: DoCommandDeps,
): AgentPort {
  const inner = deps?.agentPort ?? new RunnerAgentPort({ dataRoot, jobId, keychain: "mac" });
  return makeGovernedAgentPort({
    inner,
    config: loadControlConfig().budget,
    clock: () => new Date().toISOString(),
    jobId,
  });
}

async function runDoAction(taskParts: string[], opts: DoCommandOpts, deps?: DoCommandDeps): Promise<void> {
  const dataRoot = resolveDataRoot({ dataRoot: opts.data });
  const jobId = `do:${randomUUID()}`;
  try {
    const realm = resolveRealm(opts.realm);
    const task = taskParts.join(" ");
    const port = buildGovernedAgentPort(dataRoot, realm, jobId, deps);
    const registry = new AgentSessionRegistry();

    const rawHandle = await port.startTurn({ prompt: task, task: "task", realm, cwd: opts.cwd });
    const handle = registry.register(jobId, rawHandle);

    let model = "(unresolved)";
    for await (const event of handle.events) {
      if (event.kind === "session-start") model = event.model;
      if (event.kind === "text-delta") process.stdout.write(event.text);
    }
    await handle.done;

    console.log(`\n[${realm} · ${model}]`);
    process.exitCode = 0;
  } catch (err) {
    console.error(formatCliError(err));
    process.exitCode = 1;
  }
}

export function registerDoCommand(program: Command, deps?: DoCommandDeps): void {
  program
    .command("do")
    .description("run a governed autonomous agent session against a scoped working directory (business realm only)")
    .argument("<task...>", "the task text (multiple words accepted)")
    .requiredOption("--cwd <dir>", "scoped working directory for the agent session")
    .option("--realm <realm>", "business | personal", "business")
    .option("--data <path>", "data root")
    .exitOverride()
    .action(async (taskParts: string[], opts: DoCommandOpts) => runDoAction(taskParts, opts, deps));
}
