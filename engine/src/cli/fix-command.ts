// engine/src/cli/fix-command.ts
//
// `janus fix <intent...>` — the reactive self-repair CLI entrypoint (§1.5).
// Composition mirrors do-command.ts: an injected AgentPort (FakeAgentPort in
// tests, RunnerAgentPort in production) is handed to the kernel orchestrator
// (runEngineRepair); the auditor LLM and Keychain are wired the same way
// every other gated CLI action wires them (buildGuardedPort / MacKeychain).
// `repoRoot`/`auditorLlm`/`keychain` are all test-injectable so a test never
// has to touch the real janus repo, the real macOS Keychain, or the network.
import { randomUUID } from "node:crypto";
import type { Command } from "commander";
import { repoRoot as realRepoRoot, resolveDataRoot } from "../config/paths.js";
import { RunnerAgentPort } from "../kernel/agent/adapters/runner-agent-port.js";
import type { AgentPort } from "../kernel/agent/port.js";
import { MacKeychain, type KeychainPort } from "../kernel/control/keychain.js";
import type { LLMPort } from "../kernel/model/port.js";
import { runEngineRepair } from "../kernel/selfrepair/repair.js";
import { buildGuardedPort } from "./janus.js";
import { formatCliError } from "./format-cli-error.js";

export interface FixCommandDeps {
  agentPort?: AgentPort;
  auditorLlm?: LLMPort;
  keychain?: KeychainPort;
  repoRoot?: string;
}

interface FixCommandOpts {
  slug?: string;
  data?: string;
}

function slugify(intent: string): string {
  const slug = intent
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "repair";
}

async function runFixAction(intentParts: string[], opts: FixCommandOpts, deps?: FixCommandDeps): Promise<void> {
  const dataRoot = resolveDataRoot({ dataRoot: opts.data });
  const intent = intentParts.join(" ");
  const jobId = `fix:${randomUUID()}`;
  try {
    const repoRoot = deps?.repoRoot ?? realRepoRoot();
    const agentPort = deps?.agentPort ?? new RunnerAgentPort({ dataRoot, jobId, keychain: "mac" });
    const auditorLlm = deps?.auditorLlm ?? buildGuardedPort(dataRoot, () => "business", "engine-fix-audit");
    const keychain = deps?.keychain ?? new MacKeychain();

    const result = await runEngineRepair({
      repoRoot,
      dataRoot,
      intent,
      slug: opts.slug ?? slugify(intent),
      now: new Date().toISOString(),
      deps: { agentPort, auditorLlm, keychain },
    });

    if (!result.ok) {
      console.log(["self-repair refused:", ...result.refusals.map((r) => `  - ${r}`)].join("\n"));
      process.exitCode = 1;
      return;
    }

    console.log(`proposal ${result.proposalId} ready — try: janus engine try ${result.proposalId}`);
    process.exitCode = 0;
  } catch (err) {
    console.error(formatCliError(err));
    process.exitCode = 1;
  }
}

export function registerFixCommand(program: Command, deps?: FixCommandDeps): void {
  program
    .command("fix")
    .description("reactive self-repair: propose a GATED fix to the janus engine itself (business realm only)")
    .argument("<intent...>", "what's wrong, in your own words (multiple words accepted)")
    .option("--slug <slug>", "proposal slug (default: derived from the intent)")
    .option("--data <path>", "data root")
    .exitOverride()
    .action(async (intentParts: string[], opts: FixCommandOpts) => runFixAction(intentParts, opts, deps));
}
