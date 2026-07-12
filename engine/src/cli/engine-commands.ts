// engine/src/cli/engine-commands.ts
//
// `janus engine list|show|try|approve|reject` — the human-facing surface for
// the reactive self-repair proposal lifecycle (§1.5 of the self-repair plan,
// Task 10). Composition mirrors fix-command.ts: auditorLlm/keychain/repoRoot
// are all test-injectable so a test never touches the real janus repo, the
// real macOS Keychain, or the network. `approve` is the CLI analogue of the
// panel posting `{id, diffSha256}` — it requires `--diff-sha` to match the
// LIVE worktree's recomputed hash (applyEngineProposal re-derives everything
// itself; this command is a thin, non-authoritative front door to it).
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import { repoRoot as realRepoRoot, resolveDataRoot } from "../config/paths.js";
import { MacKeychain, type KeychainPort } from "../kernel/control/keychain.js";
import { appendLedger } from "../kernel/control/ledger.js";
import { controlHome } from "../kernel/control/paths.js";
import { deleteBranch, removeWorktree } from "../kernel/control/worktree.js";
import type { LLMPort } from "../kernel/model/port.js";
import { resolvePanelToken } from "../kernel/panel/token.js";
import { applyEngineProposal } from "../kernel/selfrepair/apply.js";
import { reloadEngine, type ReloadEngineResult } from "../kernel/selfrepair/reload.js";
import { tscBinPath } from "../kernel/selfrepair/sandbox.js";
import { launchdLabel } from "../kernel/control/launchd.js";
import {
  listOpenEngineProposals,
  readEngineProposal,
  writeEngineProposal,
} from "../kernel/selfrepair/proposal.js";
import { buildGuardedPort } from "./janus.js";
import { formatCliError } from "./format-cli-error.js";

export interface EngineCommandDeps {
  auditorLlm?: LLMPort;
  keychain?: KeychainPort;
  repoRoot?: string;
  // Test seam only — production always uses the real reloadEngine (T11).
  reloadEngine?: typeof reloadEngine;
}

interface EngineCommandOpts {
  data?: string;
}

function resolveKeychain(deps?: EngineCommandDeps): KeychainPort {
  return deps?.keychain ?? new MacKeychain();
}

function resolveRepoRoot(deps?: EngineCommandDeps): string {
  return deps?.repoRoot ?? realRepoRoot();
}

export function registerEngineCommands(program: Command, deps?: EngineCommandDeps): void {
  const engine = program
    .command("engine")
    .description("manage engine self-repair proposals (GATED, PROPOSE-only)");

  engine
    .command("list")
    .description("list open engine proposals")
    .option("--data <path>", "data root")
    .action(() => {
      const kc = resolveKeychain(deps);
      const open = listOpenEngineProposals(kc);
      if (open.length === 0) {
        console.log("(no open engine proposals)");
        return;
      }
      for (const p of open) console.log(`${p.id}  [${p.tier}]  ${p.intent}`);
    });

  engine
    .command("show")
    .description("show an engine proposal's detail, including the diff hash to approve")
    .argument("<id>", "proposal id")
    .option("--data <path>", "data root")
    .action((id: string) => {
      const kc = resolveKeychain(deps);
      try {
        const p = readEngineProposal(id, kc);
        console.log(`id: ${p.id}`);
        console.log(`intent: ${p.intent}`);
        console.log(`tier: ${p.tier}`);
        console.log(`disposition: ${p.disposition ?? "open"}`);
        console.log(`diffSha256: ${p.diffSha256}`);
        console.log(`branch: ${p.branch ?? "(none)"}`);
        console.log(`--- diff ---\n${p.diff}`);
      } catch (err) {
        console.error(formatCliError(err));
        process.exitCode = 1;
      }
    });

  engine
    .command("try")
    .description("build the candidate worktree and serve it on 127.0.0.1:7778 for a live look")
    .argument("<id>", "proposal id")
    .option("--data <path>", "data root")
    .action((id: string, opts: EngineCommandOpts) => {
      const kc = resolveKeychain(deps);
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      try {
        const p = readEngineProposal(id, kc);
        if (!p.worktreePath) {
          console.log("proposal has no worktree to try");
          process.exitCode = 1;
          return;
        }
        const distTry = join(p.worktreePath, "engine", "dist.try");
        execFileSync(
          process.execPath,
          [tscBinPath(), "-p", join(p.worktreePath, "engine", "tsconfig.json"), "--outDir", distTry],
          { cwd: p.worktreePath, stdio: "inherit" },
        );
        const child = spawn(
          process.execPath,
          [join(distTry, "cli", "janus.js"), "panel", "serve", "--port", "7778", "--data", dataRoot],
          { detached: true, stdio: "ignore" },
        );
        child.unref();
        mkdirSync(controlHome(), { recursive: true, mode: 0o700 });
        writeFileSync(
          join(controlHome(), "candidate.pid.json"),
          `${JSON.stringify({ pid: child.pid, proposalId: id, port: 7778 })}\n`,
        );
        console.log(`try it: http://127.0.0.1:7778/?token=${resolvePanelToken()}`);
      } catch (err) {
        console.error(formatCliError(err));
        process.exitCode = 1;
      }
    });

  engine
    .command("approve")
    .description("approve an engine proposal (hash-pinned re-verify + operator merge with lineage)")
    .argument("<id>", "proposal id")
    .requiredOption("--diff-sha <sha>", "the diffSha256 shown by `janus engine show` — must match the live worktree")
    .option("--data <path>", "data root")
    .action(async (id: string, opts: EngineCommandOpts & { diffSha: string }) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const repoRoot = resolveRepoRoot(deps);
      const kc = resolveKeychain(deps);
      const auditorLlm = deps?.auditorLlm ?? buildGuardedPort(dataRoot, () => "business", "engine-approve-audit");
      try {
        const result = await applyEngineProposal({
          repoRoot,
          dataRoot,
          proposalId: id,
          diffSha256: opts.diffSha,
          now: new Date().toISOString(),
          deps: { auditorLlm, keychain: kc },
        });
        if (!result.applied) {
          console.log(`approve refused: ${result.reason}`);
          process.exitCode = 1;
          return;
        }
        console.log(`approved and merged: ${result.mergeSha}`);

        // §1.3: build the merge into dist.next, probe it, bank last-good,
        // swap. This CLI invocation is a one-shot process, not the
        // supervised panel daemon — process.exit(0) here would do nothing
        // useful — so "exit" is instead a best-effort `launchctl kickstart`
        // of the ALREADY-RUNNING daemon, which is what launchd's KeepAlive
        // actually needs to respawn it under the boot shim's probation.
        // Never fatal: a reload hiccup must not make a successful merge look
        // like a failed approve.
        const doReload = deps?.reloadEngine ?? reloadEngine;
        try {
          const reloadResult: ReloadEngineResult = await doReload({
            repoRoot,
            dataRoot,
            mergeSha: result.mergeSha as string,
            now: new Date().toISOString(),
            deps: {
              keychain: kc,
              exit: () => {
                try {
                  execFileSync("launchctl", ["kickstart", "-k", `gui/${process.getuid?.() ?? 0}/${launchdLabel("panel")}`], { stdio: "pipe" });
                } catch {
                  // best-effort — no supervised daemon installed (e.g. dev checkout) is not an error here.
                }
              },
            },
          });
          console.log(reloadResult.ok ? `reload: ${reloadResult.reason}` : `reload refused: ${reloadResult.reason}`);
        } catch (reloadErr) {
          console.log(`reload: ${formatCliError(reloadErr)}`);
        }
      } catch (err) {
        console.error(formatCliError(err));
        process.exitCode = 1;
      }
    });

  engine
    .command("reject")
    .description("reject an engine proposal — removes the worktree + branch")
    .argument("<id>", "proposal id")
    .option("--data <path>", "data root")
    .action((id: string) => {
      const repoRoot = resolveRepoRoot(deps);
      const kc = resolveKeychain(deps);
      const now = new Date().toISOString();
      try {
        const p = readEngineProposal(id, kc);
        if (p.disposition === "applied") {
          console.log("cannot reject: already applied");
          process.exitCode = 1;
          return;
        }
        if (p.worktreePath) removeWorktree(repoRoot, p.worktreePath);
        if (p.branch) deleteBranch(repoRoot, p.branch);
        writeEngineProposal({ ...p, disposition: "rejected" }, kc);
        appendLedger(
          { type: "engine-rejected", detail: p.intent, autonomyLevel: "OPERATOR", payload: { proposalId: id } },
          now,
        );
        console.log(`rejected: ${id}`);
      } catch (err) {
        console.error(formatCliError(err));
        process.exitCode = 1;
      }
    });
}
