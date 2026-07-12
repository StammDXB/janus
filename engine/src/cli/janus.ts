import { createInterface } from "node:readline";
import { Command } from "commander";
import { resolveDataRoot } from "../config/paths.js";
import { defaultTheme } from "./theme.js";
import { loadConstitution } from "../config/load-constitution.js";
import { resolveRealm } from "../kernel/realm.js";
import { runTask } from "../kernel/loop.js";
import { ChatSession } from "../kernel/chat.js";
import { initData } from "./init.js";
import { isEntrypoint } from "./is-entrypoint.js";
import { ClaudeAdapter } from "../kernel/model/adapters/claude.js";
import { makePolicyRouter } from "../kernel/model/router.js";
import { loadModelPolicy, assertJudgeWorkerSeparation } from "../kernel/model/policy.js";
import { rememberMemory } from "../kernel/memory/remember.js";
import { retrieveMemory } from "../kernel/memory/retrieve.js";
import { reflectMemory } from "../kernel/memory/reflect.js";
import { reindexMemory } from "../kernel/memory/index-db.js";
import { LlmScorer } from "../kernel/memory/scorer.js";
import type { MemoryType } from "../kernel/memory/record.js";
import type { LLMPort } from "../kernel/model/port.js";
import { FakeAdapter } from "../kernel/model/adapters/fake.js";
import { buildCases } from "../kernel/eval/cases.js";
import { runEvalSuite, gradeAgainstBaseline } from "../kernel/eval/runner.js";
import { defaultBaselinePath, loadBaseline, saveBaseline, rebaseBaseline } from "../kernel/eval/baseline.js";
import { LlmJudge, FakeJudge } from "../kernel/eval/judge.js";
import type { EvalTier, SuiteVerdict } from "../kernel/eval/types.js";
import { buildAnticipationResults } from "../kernel/anticipation/eval-results.js";
import { computeMetrics } from "../kernel/anticipation/metrics.js";
import { formatReadinessReport } from "../kernel/anticipation/format.js";
import { makeGovernedPort } from "../kernel/control/governed-port.js";
import { makeRealmModelGuard } from "../kernel/model/realm-guard.js";
import { makePinGuard } from "../kernel/model/pin-guard.js";
import { StubScorer } from "../kernel/memory/scorer.js";
import { makeEpisodicOnTurn } from "../kernel/memory/episode.js";
import type { Realm } from "../kernel/realm.js";
import { withLock } from "../kernel/control/lock.js";
import { engagePause, releasePause, isPaused } from "../kernel/control/killswitch.js";
import { readLedger, verifyLedger, setLedgerKeychain } from "../kernel/control/ledger.js";
import { loadControlConfig } from "../kernel/control/config.js";
import { dayKey, loadDailySpend } from "../kernel/control/budget.js";
import { forgetMemory, supersedeMemory, ProtectedMemoryError } from "../kernel/memory/correct.js";
import { draftToOutbox, listOutbox, readOutboxItem, approveOutboxItem } from "../kernel/control/outbox.js";
import { requestCredential, grantCredential, revokeCredential, readCredential, listCredentials } from "../kernel/control/credentials.js";
import { MacKeychain } from "../kernel/control/keychain.js";
import { appendLedger } from "../kernel/control/ledger.js";
import { runAuditor } from "../kernel/control/auditor.js";
import { authorEphemeralSkill } from "../kernel/skills/author.js";
import { listSkills, readSkill } from "../kernel/skills/skill.js";
import type { SkillTier } from "../kernel/skills/skill.js";
import { reindexSkills, searchSkills } from "../kernel/skills/index-db.js";
import { proposeSkill, applySkill } from "../kernel/skills/promote.js";
import type { SkillEvalSpec } from "../kernel/skills/eval-spec.js";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFile, execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { homedir } from "node:os";
import { repoRoot } from "../config/paths.js";
import { constitutionIntro } from "../kernel/onboarding/intro.js";
import { runWizard } from "../kernel/onboarding/wizard.js";
import { makeReadlineAsker, type Asker } from "../kernel/onboarding/asker.js";
import { listIntegrations, readIntegration } from "../kernel/integrations/integration.js";
import { activateIntegration, installIntegration, revokeIntegration } from "../kernel/integrations/lifecycle.js";
import { APPLE_REMINDERS_ARTIFACT, APPLE_CALENDAR_ARTIFACT } from "../kernel/integrations/apple.js";
import { registerJob, readJob, listJobs, deleteJob, type ScheduledJob } from "../kernel/control/schedule.js";
import { runScheduledJob, type RunScheduledJobResult } from "../kernel/control/scheduler.js";
import { renderLaunchdPlist, installLaunchdJob, uninstallLaunchdJob, RealLaunchctl, scheduleLaunchdProgram, renderPanelDaemonPlist, renderPanelLauncherScript } from "../kernel/control/launchd.js";
import { panelLauncherPath } from "../kernel/control/paths.js";
import { assertControlMigrated, migrateControl } from "../kernel/control/migrate.js";
import { gatherPanelData } from "../kernel/panel/data.js";
import { renderPanel } from "../kernel/panel/render.js";
import { parseLayout, layoutPath } from "../kernel/panel/layout.js";
import { proposePanelLayout, applyPanelLayout } from "../kernel/panel/promote.js";
import { resolvePanelToken, panelUrlPath, resolvePanelUrl } from "../kernel/panel/token.js";
import { startPanelServer } from "../kernel/panel/server.js";
import { makePanelChat } from "../kernel/panel/chat-binding.js";
import { makePanelEvents } from "../kernel/panel/events.js";
import { runPanelAction } from "../kernel/panel/actions.js";
import { formatCliError } from "./format-cli-error.js";
import { registerCorpusCommands } from "./corpus-commands.js";
import { registerWebCommands } from "./web-command.js";
import { registerDoCommand, buildGovernedAgentPort, type DoCommandDeps } from "./do-command.js";
import { registerFixCommand, type FixCommandDeps } from "./fix-command.js";
import { registerEngineCommands, type EngineCommandDeps } from "./engine-commands.js";
import { registerVerifyCommand, type VerifyCommandDeps } from "./verify-command.js";
import { distManifestHash } from "../kernel/selfrepair/dist-manifest.js";
import { selfConfirmReload } from "../kernel/selfrepair/reload.js";
import { rollbackToLastGood } from "./rollback-command.js";
import { V1_TOOLS } from "../kernel/tools/handlers.js";
import { addGoal, readGoals } from "../kernel/goals/goals.js";
import type { GoalDomain } from "../kernel/goals/goals.js";
import { runAnticipation } from "../kernel/usermodel/anticipate.js";
import { predictNeeds } from "../kernel/usermodel/predict.js";
import { readUserModel } from "../kernel/usermodel/model.js";
import { recordApprovalOutcome, recordManualOutcome } from "../kernel/usermodel/outcome.js";
import { learnFromFeedback } from "../kernel/usermodel/feedback.js";
import { buildBrief } from "../kernel/usermodel/brief.js";
import type { Brief } from "../kernel/usermodel/brief.js";
import { recordSurfaced } from "../kernel/anticipation/events.js";

export function formatEvalReport(verdict: SuiteVerdict): string {
  const lines = verdict.results.map((r) => {
    const mark = r.pass ? "PASS" : "FAIL";
    const detail = r.detail ? ` — ${r.detail}` : "";
    return `  [${mark}] ${r.id} (${r.dimension}/${r.tier}) score=${r.score.toFixed(2)}${detail}`;
  });
  const regr = verdict.regressions.length
    ? ["Regressions vs baseline:", ...verdict.regressions.map((x) => `  ${x.id}: ${x.baseline} -> ${x.score}`)]
    : ["Regressions vs baseline: none"];
  return [
    "Janus eval",
    ...lines,
    "",
    `average score: ${verdict.averageScore.toFixed(2)} · pass rate: ${(verdict.passRate * 100).toFixed(0)}%`,
    `noRegression: ${verdict.noRegression} · meetsQualityBar: ${verdict.meetsQualityBar}`,
    `coverage: ${(verdict.coverageRatio * 100).toFixed(0)}% gated${verdict.ungatedCaseIds.length ? ` · UNGATED (no baseline): ${verdict.ungatedCaseIds.join(", ")}` : ""}`,
    ...regr,
    `VERDICT: ${verdict.pass ? "PASS" : "FAIL"}`,
  ].join("\n");
}

export function formatBrief(b: Brief): string[] {
  const lines: string[] = [];
  lines.push(`Readiness: ${b.readiness === null ? "— (no outcomes yet)" : Math.round(b.readiness * 100) + "%"}`);
  if (b.items.length === 0) {
    lines.push("Nothing prepared or anticipated right now.");
    return lines;
  }
  const tray = b.items.filter((i) => i.kind === "tray");
  const preds = b.items.filter((i) => i.kind === "prediction");
  if (tray.length > 0) {
    lines.push("Prepared for you (tray):");
    for (const item of tray) lines.push(`  - ${item.title}`);
  }
  if (preds.length > 0) {
    lines.push("Anticipated needs:");
    for (const item of preds) {
      const conf = item.confidence !== undefined ? ` (conf ${Math.round(item.confidence * 100)}%)` : "";
      lines.push(`  - ${item.title}${conf}`);
    }
  }
  return lines;
}

// ── chatStartHint ─────────────────────────────────────────────────────────────
// Pure helper: returns the dim hint line when the brief has items, else null.
// Records NO ledger event (silence discipline — the chat start is ambient awareness,
// not a surfaced event). Extracted so it can be unit-tested without entering the REPL.
export function chatStartHint(dataRoot: string, realm: import("../kernel/realm.js").Realm, now: string): string | null {
  const chatBrief = buildBrief(dataRoot, realm, now);
  if (chatBrief.items.length === 0) return null;
  return defaultTheme().dim(`I have ${chatBrief.items.length} thing(s) ready/anticipated for you — type /brief or open the panel.`);
}

export function bootSummary(dataRoot: string): string {
  const c = loadConstitution(dataRoot);
  const firstLine = c.identity.split("\n").find((l) => l.trim()) ?? "Janus";
  return `Janus booted.\n${firstLine}\nRealms: business | personal\nData: ${dataRoot}`;
}

// ── runOnboardCommand — testable onboard orchestrator ─────────────────────────
// Extracted from the CLI action so it can be unit-tested with scripted deps.
export async function runOnboardCommand(args: {
  dataRoot: string;
  realms: Realm[];
  asker: Asker;
  installer: (realm: Realm, name: string) => Promise<{ ok: boolean; reason?: string }>;
  now: string;
  print: (s: string) => void;
}): Promise<void> {
  const { dataRoot, realms, asker, installer, now, print } = args;

  try {
    print(constitutionIntro(dataRoot));
  } catch {
    // constitutionIntro throws if init hasn't run; surface the error and abort
    throw new Error("Run `janus init` before onboarding");
  }
  print("");

  for (const realm of realms) {
    const realmInstaller = (name: string) => installer(realm, name);
    const { summary } = await withLock(dataRoot, "cli:onboard", now, async () =>
      runWizard({ dataRoot, realm, asker, now, installer: realmInstaller }),
    );
    print(summary);
    if (realms.indexOf(realm) < realms.length - 1) {
      print("");
    }
  }
}

// Build the per-command model port: policy router (task class -> model) →
// governed (killswitch/budget/ledger) → realm guard. The realm guard is the
// OUTERMOST layer so a personal-realm call is refused fail-closed
// (PersonalRealmCloudWallError) before any cloud transit. realmOf is a thunk so chat's
// in-session /realm switch is evaluated per call. `deps.adapter` lets tests inject a
// FakeAdapter instead of a real ClaudeAdapter without touching the network.
// JANUS_MODEL=fake selects a deterministic, no-network adapter instead of the
// real ClaudeAdapter. Used ONLY by `janus verify`'s tier-1 CLI journeys (run
// via child_process against a temp data root, S7 T7) so cold-start/memory/
// corpus journeys exercise the real CLI with zero live model calls and zero
// spend. Any other value (or unset) leaves JANUS_MODEL to do its existing job
// as a policy-router model-name override (see resolveModel in model/router.ts)
// and the real ClaudeAdapter is used, unchanged.
function defaultAdapter(): LLMPort {
  if (process.env.JANUS_MODEL === "fake") {
    return new FakeAdapter("(janus verify tier-1: fake adapter reply)");
  }
  return new ClaudeAdapter();
}

export function buildGuardedPort(
  dataRoot: string,
  realmOf: () => Realm,
  jobId: string,
  deps?: { adapter?: LLMPort },
): LLMPort {
  const policy = loadModelPolicy(dataRoot);
  const adapter = deps?.adapter ?? defaultAdapter();
  const routed = makePolicyRouter({
    policy,
    inner: adapter,
    envOverride: process.env.JANUS_MODEL,
    onDegrade: (e) =>
      appendLedger(
        { type: "model-degraded", detail: `${e.task}: ${e.from} -> ${e.to}`, autonomyLevel: "AUTO", payload: e },
        new Date().toISOString(),
      ),
  });
  const governed = makeGovernedPort({
    inner: routed,
    // Thunk (not a snapshot): the panel daemon is long-lived, so a cockpit
    // budget edit must apply on the next model call without a restart.
    config: () => loadControlConfig().budget,
    clock: () => new Date().toISOString(),
    jobId,
  });
  return makePinGuard({
    policy,
    realmOf,
    cloud: governed,
    inner: makeRealmModelGuard({ inner: governed, realmOf }),
  });
}

// Re-exported for parity with buildGuardedPort above (tests that want the
// composition seam import it from here, same as buildGuardedPort).
export { buildGovernedAgentPort };

export function buildProgram(deps?: DoCommandDeps & FixCommandDeps & EngineCommandDeps & VerifyCommandDeps): Command {
  const program = new Command();
  program.name("janus").description("Janus — local-first personal AI OS");

  // Boot guard: refuse every action except `migrate-control` itself while
  // un-migrated legacy control-plane files (killswitch, ledger, credentials,
  // panel token) still sit under the agent-writable data root. Otherwise an
  // upgrade between "code deployed" and "migration run" would silently read
  // the killswitch as unpaused from the new (empty) location.
  program.hook("preAction", (_thisCommand, actionCommand) => {
    if (actionCommand.name() === "migrate-control") return;
    const opts = actionCommand.opts() as { data?: string };
    assertControlMigrated(resolveDataRoot({ dataRoot: opts?.data }));
  });

  // The two vetted Apple surfaces this build ships. The artifact bytes are what the
  // registry pins by SHA-256 and what activate re-verifies. New surfaces append here.
  const APPLE_SURFACES: Record<string, { artifact: string; registryId: string; surface: string }> = {
    "apple-reminders": { artifact: APPLE_REMINDERS_ARTIFACT, registryId: "apple-reminders", surface: "reminders" },
    "apple-calendar": { artifact: APPLE_CALENDAR_ARTIFACT, registryId: "apple-calendar", surface: "calendar" },
  };

  program.command("init").description("seed a zero-state data tree")
    .option("--data <path>", "data root")
    .action((opts) => {
      const t = defaultTheme();
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const res = initData(dataRoot);
      console.log(`${t.success("✓")} Janus initialized (${res.created.length} created, ${res.skipped.length} already present) at ${dataRoot}`);
      console.log(`${t.dim("Next:")} ${t.heading("janus onboard")} ${t.dim("to set yourself up.")}`);
    });

  program.command("boot").description("load constitution and report identity")
    .option("--data <path>", "data root")
    .action((opts) => {
      const t = defaultTheme();
      console.log(t.banner());
      console.log(bootSummary(resolveDataRoot({ dataRoot: opts.data })));
    });

  program.command("uninstall").description("how to remove Janus (prints the steps; your data is kept)")
    .action(() => {
      const t = defaultTheme();
      const repo = repoRoot();
      console.log(t.heading("To uninstall Janus:"));
      console.log(`  ${t.brand(`${repo}/uninstall.sh`)}   ${t.dim("removes the janus command. Your data is kept.")}`);
      console.log(`  ${t.warn(`rm -rf "${repo}"`)}   ${t.dim("removes everything, including your data (memories, ledger, constitution).")}`);
    });

  program.command("run").description("run a task in a realm")
    .argument("<task...>", "the task text (multiple words accepted)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (taskParts: string[], opts) => {
      const task = taskParts.join(" ");
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const llm = buildGuardedPort(dataRoot, () => realm, "run");
      const { output, model } = await runTask({ task, realm, dataRoot, llm, now: new Date().toISOString() });
      console.log(`[${realm} · ${model}]\n${output}`);
    });

  program.command("remember").description("store a memory in a realm")
    .argument("<text...>", "the memory text")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--type <type>", "episodic | semantic | procedural", "semantic")
    .option("--data <path>", "data root")
    .action(async (textParts: string[], opts) => {
      const body = textParts.join(" ");
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const mtype = opts.type as MemoryType;
      const scorer = realm === "personal"
        ? new StubScorer(5)
        : new LlmScorer(buildGuardedPort(dataRoot, () => realm, "remember"));
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "cli:remember", now, () => rememberMemory({
        dataRoot, realm, body, mtype, provenance: "user", now, scorer,
      }));
      if (result.written) {
        console.log(`remembered: ${result.path}`);
      } else {
        console.log(`not written: ${result.reason}`);
      }
    });

  program.command("recall").description("retrieve memories matching a query")
    .argument("<query...>", "the search query")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((queryParts: string[], opts) => {
      const query = queryParts.join(" ");
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const result = retrieveMemory(dataRoot, realm, query, new Date().toISOString());
      const coreBodies = result.core.map((r) => r.body);
      const relevantBodies = result.relevant.map((h) => h.body);
      const all = [...coreBodies, ...relevantBodies];
      if (all.length === 0) {
        console.log("(no memories found)");
      } else {
        all.forEach((b) => console.log(`- ${b}`));
      }
    });

  program.command("reflect").description("distil episodic memories into semantic ones")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const llm = buildGuardedPort(dataRoot, () => realm, "reflect");
      const scorer = new LlmScorer(llm);
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "cli:reflect", now, () => reflectMemory({
        dataRoot, realm, llm, now, scorer,
      }));
      console.log(`reflect: distilled ${result.distilled}, pruned ${result.pruned}`);
    });

  program.command("reindex").description("rebuild the memory search index")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "cli:reindex", now, async () => reindexMemory(dataRoot));
      console.log(`reindex: indexed ${result.indexed} records`);
    });

  program.command("chat").description("start an interactive chat session with Janus")
    .option("--realm <realm>", "business | personal", "business")
    .option("--panel", "also open the live control panel in your browser")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      let session: ChatSession;
      const llm = buildGuardedPort(dataRoot, () => session.getRealm(), "chat");
      session = new ChatSession({
        dataRoot,
        realm,
        llm,
        onTurn: makeEpisodicOnTurn(dataRoot, realm),
        agentPortFactory: (jobId: string) => buildGovernedAgentPort(dataRoot, realm, jobId),
      });

      const t = defaultTheme();
      console.log(t.banner());
      console.log(t.heading(`You are in your ${realm} realm.`) + " " + t.dim("(business and personal are walled apart)"));
      console.log(t.dim("Type /help for commands, /capabilities to see what I can do, /exit or Ctrl-D to quit.") + "\n");

      // --panel: open the live cockpit (the supervised loopback daemon) in the
      // browser, then drop into the terminal chat. Best-effort: the URL is always
      // printed so a failed `open` still leaves something clickable.
      if (opts.panel) {
        const url = resolvePanelUrl(7777);
        if (process.platform === "darwin") {
          execFile("open", [url], () => { /* best-effort: URL printed below */ });
        }
        console.log(t.heading("Panel:") + " " + url + "\n");
      }

      const hint = chatStartHint(dataRoot, realm, new Date().toISOString());
      if (hint !== null) console.log(hint);

      await runChatLoop(session, dataRoot, llm);
    });

  const evalCmd = program.command("eval").description("run the behavioral eval suite and grade against the baseline")
    .option("--live", "also run the live tier (real Claude + LLM judge)", false)
    .option("--update-baseline", "write current scores as the new baseline (only on a passing verdict)", false)
    .option("--baseline <path>", "baseline file path")
    .option("--data <path>", "data root (used for the anticipation metrics read from the ledger)")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const tiers: EvalTier[] = opts.live ? ["deterministic", "live"] : ["deterministic"];
      // One guarded port for both worker and judge (killswitch/budget/realm-guarded);
      // separation is by task class (chat/task -> sonnet, judge -> opus). Enforce that on
      // the ON-DISK policy at eval startup — not a compile-time constant — so an edit to
      // control/model-policy.json that collapses judge into the worker tier (the
      // self-preference failure mode) fails the gate here before any live judging runs.
      assertJudgeWorkerSeparation(loadModelPolicy(dataRoot));
      const livePort = opts.live ? buildGuardedPort(dataRoot, () => "business", "eval-live") : undefined;
      const ctx = {
        llm: livePort ?? new FakeAdapter("(deterministic tier: model unused)"),
        judge: livePort ? new LlmJudge(livePort) : new FakeJudge({ score: 1, pass: true, detail: "" }),
        now: new Date().toISOString(),
      };
      const results = await runEvalSuite(buildCases(), ctx, { tiers });
      const anticipation = buildAnticipationResults(dataRoot, ctx.now);
      const all = [...results, ...anticipation];
      const baselinePath = opts.baseline ?? defaultBaselinePath();
      const verdict = gradeAgainstBaseline(all, loadBaseline(baselinePath));
      console.log(formatEvalReport(verdict));
      if (opts.updateBaseline) {
        if (verdict.pass) {
          saveBaseline(baselinePath, all);
          console.log(`baseline updated: ${baselinePath}`);
        } else {
          console.log("baseline NOT updated: verdict FAIL — fix the regression or use `janus eval rebase` (operator-only)");
        }
      }
      process.exitCode = verdict.pass ? 0 : 1;
    });

  evalCmd.command("rebase")
    .description("operator-only: explicitly lower a recorded baseline floor (requires --reason)")
    .argument("<id>", "eval case id")
    .argument("<score>", "new floor score")
    .requiredOption("--reason <text>", "why this floor is being lowered")
    .option("--baseline <path>", "baseline file path")
    .option("--data <path>", "data root")
    .action((id: string, scoreArg: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const baselinePath = opts.baseline ?? defaultBaselinePath();
      const now = new Date().toISOString();
      const score = Number(scoreArg);
      const { previous, next } = rebaseBaseline(baselinePath, id, score, {
        operator: "lucas",
        reason: opts.reason,
        now,
      });
      appendLedger({
        type: "baseline-rebase",
        detail: `${id}: ${previous} -> ${next}`,
        autonomyLevel: "OPERATOR",
        payload: { id, previous, next, reason: opts.reason },
      }, now);
      console.log(`rebased ${id}: ${previous} -> ${next}`);
    });

  program.command("migrate-control").description("relocate the control plane (ledger, killswitch, credentials, panel token) from the data root into ~/.janus/control")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const outcome = migrateControl({ dataRoot, now });
      if (outcome.status === "migrated") {
        console.log(`migrated: ${outcome.files.join(", ")}`);
        console.log(`backup: ${outcome.backupDir}`);
        console.log("next: janus panel install --port 7777");
      } else if (outcome.status === "already-migrated") {
        console.log("already migrated — nothing to do");
      } else if (outcome.status === "fresh-install") {
        console.log("fresh install — control home initialized, nothing to migrate");
      } else {
        console.error(`refused: ${outcome.reason}`);
        process.exitCode = 1;
      }
    });

  program.command("pause").description("engage the killswitch — hard-abort the next model call")
    .argument("[reason...]", "why")
    .option("--data <path>", "data root")
    .action((reasonParts: string[], opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const reason = reasonParts.join(" ") || "operator pause";
      engagePause(reason, new Date().toISOString());
      console.log(`paused: ${reason}`);
    });

  program.command("resume").description("release the killswitch")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      releasePause(new Date().toISOString());
      console.log(isPaused() ? "still paused" : "resumed");
    });

  program.command("ledger").description("show the autonomy ledger")
    .option("--verify", "verify the hash chain", false)
    .option("--tail <n>", "show the last N entries", "10")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      if (opts.verify) {
        const v = verifyLedger();
        console.log(v.ok ? "ledger: OK (chain intact)" : `ledger: BROKEN at seq ${v.brokenAt}`);
        return;
      }
      const entries = readLedger();
      const n = Number(opts.tail) || 10;
      for (const e of entries.slice(-n)) {
        console.log(`#${e.seq} ${e.ts} [${e.type}] ${e.detail}`);
      }
      if (entries.length === 0) console.log("(ledger empty)");
    });

  program.command("budget").description("show today's spend against the cap")
    .option("--data <path>", "data root")
    .action(() => {
      const cfg = loadControlConfig().budget;
      const day = dayKey(new Date().toISOString());
      const spend = loadDailySpend(day);
      console.log(`budget (${day}): ${spend.calls}/${cfg.dailyCallCap} calls · ${spend.tokens}/${cfg.dailyTokenCap} tokens · $${spend.costUSD.toFixed(4)} · per-job cap ${cfg.perJobCallCap}`);
    });

  program.command("readiness").description("show the rolling anticipation metrics (readiness rate + guardrails)")
    .option("--window <days>", "rolling window in days", "7")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const windowDays = Number(opts.window) || 7;
      const current = computeMetrics(dataRoot, now, { windowDays });
      const prevNow = new Date(Date.parse(now) - windowDays * 86_400_000).toISOString();
      const previous = computeMetrics(dataRoot, prevNow, { windowDays });
      console.log(formatReadinessReport(current, previous));
      console.log("(to lock this week's gains as the new floor: janus eval --update-baseline)");
    });

  program.command("brief").description("show what is ready/anticipated right now (answer-first)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const b = buildBrief(dataRoot, realm, now);
      for (const line of formatBrief(b)) console.log(line);
      if (b.items.length > 0) {
        await withLock(dataRoot, "cli:brief", now, async () =>
          recordSurfaced(dataRoot, { realm, welcome: false }, now)
        );
      }
    });

  // ── forget command ────────────────────────────────────────────────────────

  program.command("forget").description("permanently delete a memory (GATED — auditor pre-check)")
    .argument("<id>", "memory ID")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      try {
        await withLock(dataRoot, "cli:forget", now, async () => {
          const governedPort = buildGuardedPort(dataRoot, () => realm, "forget");
          const verdict = await runAuditor(governedPort, {
            intent: "forget memory " + id,
            diff: "(removal of memory record " + id + ")",
          });
          if (verdict.verdict === "CONCERN") {
            console.log("forget blocked by auditor:");
            verdict.findings.forEach((f) => console.log(`  ${f}`));
            return;
          }
          forgetMemory(dataRoot, realm, id);
          appendLedger({ type: "memory-forgotten", detail: id, autonomyLevel: "OPERATOR" }, now);
          console.log(`forgotten: ${id}`);
        });
      } catch (err) {
        if (err instanceof ProtectedMemoryError) {
          console.log(`forget refused: ${err.message}`);
          process.exitCode = 1;
        } else {
          throw err;
        }
      }
    });

  // ── supersede command ──────────────────────────────────────────────────────

  program.command("supersede").description("replace a memory with a corrected version (GATED)")
    .argument("<id>", "memory ID to supersede")
    .argument("<newtext...>", "corrected memory text")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (id: string, textParts: string[], opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const scorer = realm === "personal"
        ? new StubScorer(5)
        : new LlmScorer(buildGuardedPort(dataRoot, () => realm, "supersede"));
      const res = await withLock(dataRoot, "cli:supersede", now, () => {
        return supersedeMemory({ dataRoot, realm, id, newBody: textParts.join(" "), now, scorer }).then((r) => {
          appendLedger({
            type: "memory-superseded", detail: id, autonomyLevel: "OPERATOR",
            payload: { oldId: r.oldId, newId: r.newId },
          }, now);
          return r;
        });
      });
      console.log(`superseded: ${res.oldId} → ${res.newId}`);
    });

  // ── outbox command group ───────────────────────────────────────────────────

  const outbox = program.command("outbox").description("manage the outbox");

  outbox.command("draft")
    .description("draft an outbox item (AUTO)")
    .requiredOption("--realm <realm>", "business | personal")
    .requiredOption("--kind <kind>", "item kind (e.g. email, post)")
    .requiredOption("--title <title>", "item title")
    .argument("<body...>", "item body text")
    .option("--data <path>", "data root")
    .action(async (bodyParts: string[], opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const item = await withLock(dataRoot, "cli:outbox", now, () => {
        const drafted = draftToOutbox(dataRoot, realm, { kind: opts.kind, title: opts.title, body: bodyParts.join(" ") }, now);
        appendLedger({ type: "outbox-drafted", detail: drafted.title, autonomyLevel: "AUTO" }, now);
        return Promise.resolve(drafted);
      });
      console.log(`drafted: ${item.id}`);
    });

  outbox.command("list")
    .description("list outbox items for a realm")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const items = listOutbox(dataRoot, realm);
      if (items.length === 0) { console.log("(no outbox items)"); return; }
      items.forEach((item) => console.log(`${item.id}  [${item.status}]  ${item.title}`));
    });

  outbox.command("show")
    .description("show outbox item metadata")
    .argument("<id>", "item ID")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const item = readOutboxItem(dataRoot, realm, id);
      console.log(`id: ${item.id}\nrealm: ${item.realm}\nkind: ${item.kind}\ntitle: ${item.title}\nstatus: ${item.status}\ncreatedAt: ${item.createdAt}`);
    });

  outbox.command("approve")
    .description("approve a drafted outbox item (GATED)")
    .argument("<id>", "item ID")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      let pid: string | null = null;
      await withLock(dataRoot, "cli:outbox", now, async () => {
        approveOutboxItem(dataRoot, realm, id);
        appendLedger({ type: "outbox-approved", detail: id, autonomyLevel: "OPERATOR" }, now);
        pid = recordApprovalOutcome(dataRoot, realm, id, now);
      });
      console.log(`approved: ${id}`);
      if (pid !== null) console.log(`recorded accepted outcome for ${pid}`);
    });

  // ── cred command group ─────────────────────────────────────────────────────

  const cred = program.command("cred").description("manage credentials");

  cred.command("request")
    .description("request a credential slot (AUTO)")
    .argument("<name>", "credential name (slug)")
    .requiredOption("--realm <realm>", "business | personal")
    .requiredOption("--service <service>", "keychain service identifier")
    .requiredOption("--account <account>", "keychain account identifier")
    .requiredOption("--scope <scope>", "what this credential authorises")
    .option("--dial <dial>", "autonomy level A0-A5", "A1")
    .option("--data <path>", "data root")
    .action(async (name: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const ref = await withLock(dataRoot, "cli:cred", now, () => {
        const r = requestCredential({
          name, realm, service: opts.service, account: opts.account,
          scope: opts.scope, autonomyLevel: opts.dial ?? "A1",
        }, now);
        appendLedger({
          type: "credential-requested", detail: name, autonomyLevel: "AUTO",
          payload: { realm, scope: r.scope },
        }, now);
        return Promise.resolve(r);
      });
      console.log(`credential requested: ${name}`);
    });

  cred.command("grant")
    .description("grant a credential by writing the secret to the keychain (GATED)")
    .argument("<name>", "credential name")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (name: string, opts) => {
      const secret = process.env.JANUS_CRED_SECRET;
      if (!secret) {
        console.log("set JANUS_CRED_SECRET in the environment before calling cred grant");
        process.exitCode = 1;
        return;
      }
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const ref = await withLock(dataRoot, "cli:cred", now, async () => {
        const granted = grantCredential(new MacKeychain(), { name, realm, secret }, now);
        appendLedger({
          type: "credential-granted", detail: name, autonomyLevel: "OPERATOR",
          payload: { realm, scope: granted.scope, dial: granted.autonomyLevel },
        }, now);
        return granted;
      });
      console.log(`credential granted: ${name}`);
    });

  cred.command("list")
    .description("list credentials for a realm")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const refs = listCredentials(realm);
      if (refs.length === 0) { console.log("(no credentials)"); return; }
      refs.forEach((r) => console.log(`${r.name}  [${r.status}]  ${r.scope}`));
    });

  cred.command("show")
    .description("show credential metadata (never the secret)")
    .argument("<name>", "credential name")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((name: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const ref = readCredential(realm, name);
      console.log(`name: ${ref.name}\nrealm: ${ref.realm}\nservice: ${ref.service}\naccount: ${ref.account}\nscope: ${ref.scope}\nautonomyLevel: ${ref.autonomyLevel}\nstatus: ${ref.status}\nrequestedAt: ${ref.requestedAt}`);
      if (ref.grantedAt) console.log(`grantedAt: ${ref.grantedAt}`);
      if (ref.revokedAt) console.log(`revokedAt: ${ref.revokedAt}`);
    });

  cred.command("revoke")
    .description("revoke a credential and delete it from the keychain (AUTO/fail-safe)")
    .argument("<name>", "credential name")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (name: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:cred", now, async () => {
        revokeCredential(new MacKeychain(), realm, name, now);
        appendLedger({ type: "credential-revoked", detail: name, autonomyLevel: "AUTO" }, now);
      });
      console.log(`credential revoked: ${name}`);
    });

  // ── skill command group ────────────────────────────────────────────────────

  const skill = program.command("skill").description("manage skills");

  skill.command("new")
    .description("author an ephemeral skill (AUTO, under write lock)")
    .argument("<slug>", "skill name (slug)")
    .requiredOption("--realm <realm>", "business | personal")
    .requiredOption("--desc <text>", "one-line description")
    .requiredOption("--body <text>", "skill instructions (markdown)")
    .option("--data <path>", "data root")
    .action(async (slug: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const path = await withLock(dataRoot, "cli:skill-new", now, () =>
        Promise.resolve(authorEphemeralSkill({ dataRoot, realm, name: slug, description: opts.desc, body: opts.body })),
      );
      console.log(`skill created: ${path}`);
    });

  skill.command("list")
    .description("list skills in a realm")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--tier <tier>", "durable | ephemeral", "durable")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const tier = opts.tier as SkillTier;
      const slugs = listSkills(dataRoot, realm, tier);
      if (slugs.length === 0) { console.log("(no skills)"); return; }
      slugs.forEach((s) => console.log(s));
    });

  skill.command("search")
    .description("search skills by query")
    .argument("<query...>", "search terms")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((queryParts: string[], opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const query = queryParts.join(" ");
      reindexSkills(dataRoot);
      const hits = searchSkills(dataRoot, realm, query, 20);
      if (hits.length === 0) { console.log("(no results)"); return; }
      hits.forEach((h) => console.log(`${h.name} — ${h.description}`));
    });

  skill.command("show")
    .description("show a skill's frontmatter and body")
    .argument("<slug>", "skill name (slug)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--tier <tier>", "durable | ephemeral", "durable")
    .option("--data <path>", "data root")
    .action((slug: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const tier = opts.tier as SkillTier;
      const rec = readSkill(dataRoot, realm, tier, slug);
      console.log(`name: ${rec.name}\ndescription: ${rec.description}\nrealm: ${rec.realm}\ntier: ${rec.tier}\n---\n${rec.body}`);
    });

  skill.command("propose")
    .description("propose a skill for durable promotion (under write lock + governed auditor)")
    .argument("<slug>", "skill slug")
    .requiredOption("--realm <realm>", "business | personal")
    .requiredOption("--desc <text>", "one-line description")
    .requiredOption("--body <text>", "skill instructions (markdown)")
    .requiredOption("--marker <text>", "body assertion marker")
    .option("--data <path>", "data root")
    .action(async (slug: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const spec: SkillEvalSpec = {
        id: `skill:${slug}:contract`, capability: `skill:${slug}`,
        dimension: "capability", tier: "deterministic",
        description: opts.desc, assert: { bodyContains: [opts.marker] },
      };
      const auditorLlm = buildGuardedPort(dataRoot, () => realm, "skill-propose");
      const result = await withLock(dataRoot, "cli:skill-propose", now, () =>
        proposeSkill({ dataRoot, repoRoot: repoRoot(), realm, slug, description: opts.desc, body: opts.body, spec, baselinePath: defaultBaselinePath(), auditorLlm, now }),
      );
      console.log(`disposition: ${result.verdict.disposition}`);
      result.verdict.reasons.forEach((r) => console.log(`  reason: ${r}`));
    });

  skill.command("apply")
    .description("apply an approved skill proposal (operator sign-off, under write lock)")
    .argument("<proposalId>", "proposal ID")
    .option("--data <path>", "data root")
    .action(async (proposalId: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const auditorLlm = buildGuardedPort(dataRoot, () => "business", "skill-apply");
      const result = await withLock(dataRoot, "cli:skill-apply", now, () =>
        applySkill({ dataRoot, repoRoot: repoRoot(), proposalId, baselinePath: defaultBaselinePath(), auditorLlm, now }),
      );
      console.log(`applied: ${result.applied}`);
      console.log(`reason: ${result.reason}`);
    });

  // ── integration command group ────────────────────────────────────────────
  const integration = program.command("integration").description("manage integrations");

  integration.command("list")
    .description("list integrations for a realm")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const refs = listIntegrations(dataRoot, realm);
      if (refs.length === 0) { console.log("(no integrations)"); return; }
      refs.forEach((r) => console.log(`${r.name}  [${r.status}]  ${r.surface}  (${r.scopes})`));
    });

  integration.command("show")
    .description("show integration metadata")
    .argument("<name>", "integration name")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((name: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const r = readIntegration(dataRoot, realm, name);
      console.log(`name: ${r.name}\nrealm: ${r.realm}\nregistryId: ${r.registryId}\nsurface: ${r.surface}\nscopes: ${r.scopes}\nautonomyDial: ${r.autonomyDial}\nstatus: ${r.status}\ninstalledAt: ${r.installedAt}`);
    });

  integration.command("install")
    .description("install a vetted Apple integration (GATED — auditor scan + hash pin)")
    .argument("<name>", "apple-reminders | apple-calendar")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--scopes <scopes>", "comma-separated scopes", "read,create")
    .option("--dial <dial>", "autonomy level A0-A5", "A1")
    .option("--data <path>", "data root")
    .action(async (name: string, opts) => {
      const known = APPLE_SURFACES[name];
      if (!known) { console.log(`unknown surface: ${name} (known: ${Object.keys(APPLE_SURFACES).join(", ")})`); process.exitCode = 1; return; }
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const auditorLlm = buildGuardedPort(dataRoot, () => realm, "integration-install");
      const res = await withLock(dataRoot, "cli:integration", now, async () => {
        const r = await installIntegration({
          dataRoot, realm, name, registryId: known.registryId, kind: "osascript", version: "1.0.0",
          source: `local:apple.ts#${known.surface}`, surface: known.surface, scopes: opts.scopes,
          autonomyDial: opts.dial, artifactBytes: known.artifact, auditorLlm, now,
        });
        if (r.installed) appendLedger({ type: "integration-installed", detail: name, autonomyLevel: "OPERATOR", payload: { realm, surface: known.surface } }, now);
        return r;
      });
      if (!res.installed) { console.log(`install refused: ${res.reason}`); process.exitCode = 1; return; }
      console.log(`integration installed: ${name}`);
    });

  integration.command("activate")
    .description("activate an installed integration (AUTO — re-verify hash)")
    .argument("<name>", "integration name")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (name: string, opts) => {
      const known = APPLE_SURFACES[name];
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const artifact = known ? known.artifact : "";
      const now = new Date().toISOString();
      const r = await withLock(dataRoot, "cli:integration-activate", now, () => {
        const result = activateIntegration({ dataRoot, realm, name, artifactBytes: artifact });
        if (result.active) appendLedger({ type: "integration-activated", detail: name, autonomyLevel: "AUTO", payload: { realm } }, now);
        return Promise.resolve(result);
      });
      console.log(r.active ? `activated: ${name}` : `activate refused: ${r.reason}`);
      if (!r.active) process.exitCode = 1;
    });

  integration.command("revoke")
    .description("revoke an integration (AUTO, fail-safe)")
    .argument("<name>", "integration name")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (name: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:integration", now, async () => {
        revokeIntegration({ dataRoot, realm, name, now });
        appendLedger({ type: "integration-revoked", detail: name, autonomyLevel: "AUTO", payload: { realm } }, now);
      });
      console.log(`integration revoked: ${name}`);
    });

  // ── schedule command group ─────────────────────────────────────────────────
  const schedule = program.command("schedule").description("manage self-scheduled AUTO jobs");

  function describeScheduledJobResult(res: RunScheduledJobResult): string {
    if (res.kind === "observe") {
      return `${res.observed?.written ?? 0} digests written (capped ${res.observed?.capped ?? 0})`;
    }
    return `distilled ${res.distilled}, pruned ${res.pruned}, indexed ${res.indexed}`;
  }

  schedule.command("register")
    .description("register a self-scheduled job (reflect-reindex, observe, or anticipate) (AUTO)")
    .argument("<id>", "job id (slug)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--kind <kind>", "reflect-reindex | observe | anticipate", "reflect-reindex")
    .option("--hour <h>", "hour 0-23", "3")
    .option("--minute <m>", "minute 0-59", "0")
    .option("--source <dir>", "transcript source dir (observe jobs only)")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const hour = Number(opts.hour), minute = Number(opts.minute);
      const kind = opts.kind as ScheduledJob["kind"];
      const cadenceLabel = kind === "reflect-reindex" ? "nightly" : "daily";
      const job: ScheduledJob = { id, kind, realm,
        cadence: `${cadenceLabel}@${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
        hour, minute, actionClass: "AUTO", createdAt: now,
        ...(kind === "observe" && opts.source ? { params: { sourceDir: opts.source as string } } : {}) };
      await withLock(dataRoot, "cli:schedule", now, () => {
        registerJob(dataRoot, job);
        appendLedger({ type: "schedule-registered", detail: id, autonomyLevel: "AUTO", payload: { realm, cadence: job.cadence } }, now);
        return Promise.resolve();
      });
      console.log(`scheduled: ${id} (${job.cadence})`);
    });

  schedule.command("list")
    .description("list scheduled jobs")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const jobs = listJobs(dataRoot);
      if (jobs.length === 0) { console.log("(no scheduled jobs)"); return; }
      jobs.forEach((j) => console.log(`${j.id}  ${j.kind}  ${j.realm}  ${j.cadence}  lastRun=${j.lastRunAt ?? "never"}`));
    });

  schedule.command("show")
    .description("show a scheduled job")
    .argument("<id>", "job id")
    .option("--data <path>", "data root")
    .action((id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const j = readJob(dataRoot, id);
      console.log(`id: ${j.id}\nkind: ${j.kind}\nrealm: ${j.realm}\ncadence: ${j.cadence}\nactionClass: ${j.actionClass}\ncreatedAt: ${j.createdAt}\nlastRunAt: ${j.lastRunAt ?? "never"}`);
    });

  schedule.command("run")
    .description("run a scheduled job now (the launchd entry point)")
    .argument("<id>", "job id")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const job = readJob(dataRoot, id);
      const llm = buildGuardedPort(dataRoot, () => job.realm, `schedule:${id}`);
      const res = await runScheduledJob({ dataRoot, id, llm, now });
      console.log(`ran ${id} (${res.kind}): ${describeScheduledJobResult(res)}`);
    });

  schedule.command("install")
    .description("load the job into launchd (operator — writes ~/Library/LaunchAgents plist)")
    .argument("<id>", "job id")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:schedule", now, async () => {
        const { tsxPath, cliPath } = scheduleLaunchdProgram(repoRoot());
        if (!existsSync(cliPath)) {
          console.log("schedule install requires a build — run: npm run build");
          process.exitCode = 1;
          return;
        }
        const job = readJob(dataRoot, id);
        const plist = renderLaunchdPlist({ jobId: id, tsxPath, cliPath, dataRoot, hour: job.hour, minute: job.minute });
        const p = installLaunchdJob({ runner: new RealLaunchctl(), home: homedir(), jobId: id, plist });
        appendLedger({ type: "schedule-launchd-installed", detail: id, autonomyLevel: "OPERATOR", payload: { plist: p } }, now);
        console.log(`launchd job loaded: ${p}`);
      });
    });

  schedule.command("uninstall")
    .description("unload the job from launchd + remove the plist (revert)")
    .argument("<id>", "job id")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:schedule", now, async () => {
        uninstallLaunchdJob({ runner: new RealLaunchctl(), home: homedir(), jobId: id });
        appendLedger({ type: "schedule-launchd-uninstalled", detail: id, autonomyLevel: "OPERATOR" }, now);
        console.log(`launchd job unloaded: ${id}`);
      });
    });

  schedule.command("delete")
    .description("delete a scheduled job file (does not touch launchd — uninstall first)")
    .argument("<id>", "job id")
    .option("--data <path>", "data root")
    .action(async (id: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:schedule", now, async () => {
        deleteJob(dataRoot, id);
        appendLedger({ type: "schedule-deleted", detail: id, autonomyLevel: "AUTO" }, now);
        console.log(`deleted: ${id}`);
      });
    });

  // ── onboard command ────────────────────────────────────────────────────────

  program.command("onboard").description("run constitution-first onboarding for a realm")
    .option("--realm <realm>", "business | personal (omit to run both)")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realms: Realm[] = opts.realm ? [resolveRealm(opts.realm)] : ["business", "personal"];
      const now = new Date().toISOString();

      const installer = async (realm: Realm, name: string): Promise<{ ok: boolean; reason?: string }> => {
        const known = APPLE_SURFACES[name];
        if (!known) return { ok: false, reason: `unknown integration: ${name}` };
        try {
          const auditorLlm = buildGuardedPort(dataRoot, () => realm, "integration-install");
          const r = await installIntegration({
            dataRoot, realm, name, registryId: known.registryId, kind: "osascript",
            version: "1.0.0", source: `local:apple.ts#${known.surface}`, surface: known.surface,
            scopes: "read,create", autonomyDial: "A1", artifactBytes: known.artifact, auditorLlm, now,
          });
          if (r.installed) {
            appendLedger({ type: "integration-installed", detail: name, autonomyLevel: "OPERATOR", payload: { realm, surface: known.surface } }, now);
          }
          return { ok: r.installed, reason: r.reason };
        } catch (e) {
          return { ok: false, reason: String(e) };
        }
      };

      const theme = defaultTheme();
      console.log(theme.banner());
      console.log(`${theme.heading("👋 Welcome. Let's set you up.")} ${theme.dim("It takes about two minutes, and you can change any answer later.")}`);
      console.log("");

      await runOnboardCommand({
        dataRoot, realms, asker: makeReadlineAsker(theme), installer, now,
        print: (s) => console.log(s),
      });
    });

  // GET /api/health's gitSha (§1.3, T11) — best-effort, "unknown" fail-closed
  // rather than crashing the health probe over a git hiccup.
  function readGitHeadSha(root: string): string {
    try {
      return execFileSync("git", ["-C", root, "rev-parse", "HEAD"], { stdio: "pipe" }).toString().trim();
    } catch {
      return "unknown";
    }
  }

  // ── panel command group ──────────────────────────────────────────────────
  const panel = program.command("panel").description("the local control panel (BC4)");

  panel.command("render")
    .description("render the cockpit to a static HTML file (loopback/local only)")
    .option("--out <path>", "output HTML path")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      const out = opts.out ?? join(dataRoot, "control", "panel.html");
      await withLock(dataRoot, "cli:panel", now, async () => {
        const layout = parseLayout(readFileSync(layoutPath(dataRoot), "utf8"));
        const data = await gatherPanelData(dataRoot, now);
        writeFileSync(out, renderPanel(layout, data));
      });
      console.log(`panel rendered: ${out}`);
    });

  panel.command("propose")
    .description("propose a new panel layout for gated promotion (PROPOSE-only)")
    .requiredOption("--layout <file>", "path to the candidate panel.layout.json")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const newLayoutJson = readFileSync(opts.layout, "utf8");
      // Business-realm auditor is intentional: panel layout is catalog-only config with NO personal content, so it never crosses the personal cloud-wall.
      const auditorLlm = buildGuardedPort(dataRoot, () => "business", "panel-propose");
      const result = await withLock(dataRoot, "cli:panel", now, () =>
        proposePanelLayout({ dataRoot, repoRoot: repoRoot(), realm, newLayoutJson, baselinePath: defaultBaselinePath(), auditorLlm, now }),
      );
      console.log(`disposition: ${result.verdict.disposition}`);
      result.verdict.reasons.forEach((r) => console.log(`  reason: ${r}`));
    });

  panel.command("apply")
    .description("apply an approved panel-layout proposal (operator sign-off)")
    .argument("<proposalId>", "proposal ID (panel-layout)")
    .option("--data <path>", "data root")
    .action(async (proposalId: string, opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      // Business-realm auditor is intentional: panel layout is catalog-only config with NO personal content, so it never crosses the personal cloud-wall.
      const auditorLlm = buildGuardedPort(dataRoot, () => "business", "panel-apply");
      const result = await withLock(dataRoot, "cli:panel", now, () =>
        applyPanelLayout({ dataRoot, repoRoot: repoRoot(), proposalId, baselinePath: defaultBaselinePath(), auditorLlm, now }),
      );
      console.log(`applied: ${result.applied}`);
      console.log(`reason: ${result.reason}`);
    });

  panel.command("serve")
    .description("start the loopback panel HTTP server")
    .option("--port <n>", "port to listen on", "7777")
    .option("--realm <r>", "realm", "business")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const port = parseInt(opts.port, 10);
      const now = () => new Date().toISOString();
      // Stable, persisted token so the supervised panel keeps ONE URL across
      // restarts (launchd KeepAlive re-execs this command — a random token would
      // invalidate the operator's bookmark every restart).
      const token = resolvePanelToken();
      const llm = buildGuardedPort(dataRoot, () => realm, "panel-chat");
      const auditorLlm = buildGuardedPort(dataRoot, () => realm, "panel-action");
      // ONE bus, passed to both the chat controller and the server — an
      // unpinned bus is exactly the silent-failure class this wave kills
      // (SSE would show nothing, with no error to surface it).
      const events = makePanelEvents();
      const chatApi = makePanelChat(dataRoot, realm, llm, events, (jobId: string) => buildGovernedAgentPort(dataRoot, realm, jobId));
      const action = (name: string, a: unknown, n: string) =>
        runPanelAction({ dataRoot, realm, repoRoot: repoRoot(), baselinePath: defaultBaselinePath(), name, args: a as Record<string, unknown>, now: n, llm, auditorLlm });
      const health = () => ({ gitSha: readGitHeadSha(repoRoot()), distHash: distManifestHash(join(repoRoot(), "engine", "dist")) });
      // Self-confirm (§1.3, T11): if this boot is under reload probation,
      // clear the intent (survived) or ledger a rollback the shim already
      // performed. Never allowed to crash panel startup itself.
      try {
        selfConfirmReload({ repoRoot: repoRoot(), keychain: new MacKeychain(), now: now() });
      } catch { /* self-confirm is best-effort; panel startup must never depend on it */ }
      const handle = await startPanelServer({ dataRoot, realm, port, token, chat: chatApi.send, chatApi, action, now, events, health });
      // Write the live URL where the operator / launchd log can find it.
      writeFileSync(panelUrlPath(), handle.url + "\n");
      console.log(`Panel: ${handle.url}`);
      console.log(`loopback-only (127.0.0.1); token-protected; Ctrl-C to stop`);
    });

  panel.command("install")
    .description("install + load the always-on panel daemon (launchd KeepAlive, loopback only)")
    .option("--port <n>", "port to listen on", "7777")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const port = parseInt(opts.port, 10);
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:panel", now, async () => {
        const { cliPath } = scheduleLaunchdProgram(repoRoot());
        if (!existsSync(cliPath)) {
          console.log("panel install requires a build — run: npm run build");
          process.exitCode = 1;
          return;
        }
        const launcherPath = panelLauncherPath();
        mkdirSync(dirname(launcherPath), { recursive: true, mode: 0o700 });
        writeFileSync(launcherPath, renderPanelLauncherScript({ cliPath, dataRoot, port }), { mode: 0o755 });
        const plist = renderPanelDaemonPlist({ launcherPath });
        const p = installLaunchdJob({ runner: new RealLaunchctl(), home: homedir(), jobId: "panel", plist });
        appendLedger({ type: "panel-daemon-installed", detail: `port ${port}`, autonomyLevel: "OPERATOR", payload: { plist: p } }, now);
        console.log(`panel daemon loaded: ${p}`);
        console.log(`panel: http://127.0.0.1:${port}/?token=${resolvePanelToken()}`);
      });
    });

  panel.command("uninstall")
    .description("unload + remove the panel daemon launchd agent (revert)")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const now = new Date().toISOString();
      await withLock(dataRoot, "cli:panel", now, async () => {
        uninstallLaunchdJob({ runner: new RealLaunchctl(), home: homedir(), jobId: "panel" });
        appendLedger({ type: "panel-daemon-uninstalled", detail: "panel", autonomyLevel: "OPERATOR" }, now);
        console.log("panel daemon unloaded");
      });
    });

  // ── goals command group ───────────────────────────────────────────────────
  const goals = program.command("goals").description("manage realm goals");

  goals.command("add")
    .description("add a goal in a domain")
    .argument("<statement...>", "goal statement (multiple words accepted)")
    .requiredOption("--realm <realm>", "business | personal")
    .requiredOption("--domain <domain>", "economical | emotional | professional | personal-projects | social")
    .option("--data <path>", "data root")
    .action(async (statementParts: string[], opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const statement = statementParts.join(" ");
      const now = new Date().toISOString();
      try {
        await withLock(dataRoot, "cli:goals", now, async () => {
          addGoal(dataRoot, realm, opts.domain as GoalDomain, statement, now);
          appendLedger({ type: "goal-added", detail: opts.domain, autonomyLevel: "OPERATOR" }, now);
        });
        console.log(`added ${opts.domain} goal`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.log(`error: ${msg}`);
        process.exitCode = 1;
      }
    });

  goals.command("list")
    .description("list goals for a realm")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const all = readGoals(dataRoot, realm);
      if (all.length === 0) {
        console.log("(no goals yet — add with: janus goals add ...)");
        return;
      }
      // Group by domain preserving insertion order
      const byDomain = new Map<string, string[]>();
      for (const g of all) {
        const existing = byDomain.get(g.domain) ?? [];
        byDomain.set(g.domain, [...existing, g.statement]);
      }
      for (const [domain, statements] of byDomain) {
        console.log(`### ${domain}`);
        for (const s of statements) {
          console.log(`- ${s}`);
        }
      }
    });

  // ── corpus command groups (vault add/list, ingest, corpus search) ──────────
  registerCorpusCommands(program);

  // ── web command group (allow/enable/disable/list — governs web.fetch) ─────
  registerWebCommands(program);

  // ── do command (AgentPort — governed autonomous session, business only) ───
  registerDoCommand(program, deps);

  // ── fix command (reactive self-repair — business only, PROPOSE-only) ──────
  registerFixCommand(program, deps);

  // ── engine command group (self-repair proposal lifecycle: list/show/try/approve/reject) ──
  registerEngineCommands(program, deps);

  // ── verify command (layered verification suite — tiers 0-2 free, --live adds tier 3) ──
  // The tier-3 drill port is the GOVERNED one (killswitch + budget + ledger), so a live
  // drill's real calls are metered exactly like any other spend. Injected here rather
  // than imported inside verify-command.ts, which janus.ts already imports — reaching
  // back for buildGuardedPort from there would be a cycle.
  registerVerifyCommand(program, {
    ...deps,
    makeLlmPort:
      deps?.makeLlmPort ?? ((dataRoot: string) => buildGuardedPort(dataRoot, () => "business", "verify")),
  });

  // ── rollback command (§1.3/§1.5 — dist-only restore of last-good, the escape hatch) ──
  program.command("rollback")
    .description("dist-only restore of last-good (the escape hatch) — never touches git")
    .action(() => {
      const result = rollbackToLastGood(repoRoot());
      if (!result.ok) {
        console.log(`rollback refused: ${result.reason}`);
        process.exitCode = 1;
        return;
      }
      console.log(result.reason);
      console.log("relaunch the panel daemon (or `launchctl kickstart -k com.janus.panel`) to boot the restored dist.");
    });

  // ── user-model command group ───────────────────────────────────────────────
  const userModel = program.command("user-model").description("manage the user model");

  userModel.command("show")
    .description("show the user model for a realm (no model call)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action((opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const m = readUserModel(dataRoot, realm);
      if (m.entries.length === 0) {
        console.log("(no user-model entries yet)");
        return;
      }
      // Group by section
      const bySection = new Map<string, typeof m.entries>();
      for (const e of m.entries) {
        const existing = bySection.get(e.section) ?? [];
        bySection.set(e.section, [...existing, e]);
      }
      for (const [section, entries] of bySection) {
        console.log(`### ${section}`);
        for (const e of entries) {
          console.log(`- [${e.id}|conf=${e.confidence.toFixed(2)}|h=${e.hits}/m=${e.misses}] ${e.text}`);
        }
      }
    });

  // ── predict command ────────────────────────────────────────────────────────
  program.command("predict")
    .description("predict Lucas's next needs (governed, business realm only)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const llm = buildGuardedPort(dataRoot, () => realm, "predict");
      const now = new Date().toISOString();
      const needs = await withLock(dataRoot, "cli:predict", now, () =>
        predictNeeds({ llm, dataRoot, realm, now }),
      );
      if (needs.length === 0) {
        console.log("(no needs predicted)");
        return;
      }
      needs.forEach((n, i) => {
        console.log(`${i + 1}. [${n.kind}|conf=${n.confidence.toFixed(2)}] ${n.need}`);
      });
    });

  // ── anticipate command ─────────────────────────────────────────────────────
  program.command("anticipate")
    .description("run the full anticipation loop (update model → predict → prepare top need)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const llm = buildGuardedPort(dataRoot, () => realm, "anticipate");
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "cli:anticipate", now, () =>
        runAnticipation({ llm, dataRoot, realm, now }),
      );
      console.log(`predicted: ${result.predicted}`);
      if (result.preparedOutboxId) {
        console.log(`prepared: ${result.preparedOutboxId} (outbox draft — run: janus outbox list --realm ${realm})`);
      } else {
        console.log("prepared: nothing (no needs predicted or all skipped)");
      }
    });

  // ── outcome command ────────────────────────────────────────────────────────
  program.command("outcome")
    .description("record a manual anticipation outcome (accepted | edited | ignored)")
    .requiredOption("--realm <realm>", "business | personal")
    .option("--data <path>", "data root")
    .option("--prediction <id>", "prediction ID to link (omit for un-anticipated misses)")
    .option("--verdict <verdict>", "accepted | edited | ignored (default: accepted, or ignored if --missed)")
    .option("--missed", "mark the need as not-ready (sets ready=false)", false)
    .option("--lead-ms <n>", "lead time in milliseconds")
    .action(async (opts) => {
      const dataRoot = resolveDataRoot({ dataRoot: opts.data });
      const realm = resolveRealm(opts.realm);
      const now = new Date().toISOString();
      const ready = !opts.missed;
      const verdict = opts.missed
        ? "ignored"
        : ((opts.verdict ?? "accepted") as "accepted" | "edited" | "ignored");
      if (opts.leadMs !== undefined && Number.isNaN(Number(opts.leadMs))) {
        throw new Error("--lead-ms must be a number");
      }
      await withLock(dataRoot, "cli:outcome", now, async () => {
        recordManualOutcome(
          dataRoot,
          realm,
          {
            predictionId: opts.prediction,
            ready,
            verdict,
            leadMs: opts.leadMs !== undefined ? Number(opts.leadMs) : undefined,
          },
          now,
        );
      });
      const link = opts.prediction ? ` for ${opts.prediction}` : "";
      console.log(`outcome recorded: ${verdict} (ready=${ready})${link}`);
    });

  return program;
}

// ── ChatLineResult ─────────────────────────────────────────────────────────

export type ChatLineResult =
  | { action: "continue" }
  | { action: "exit" };

// ── dispatchChatLine ───────────────────────────────────────────────────────
//
// Pure per-line handler. Exported so it can be unit-tested without real I/O.
// Returns { action: "exit" } when the caller should terminate the loop.
// All output is written via the `write` callback so tests can capture it.

export async function dispatchChatLine(
  line: string,
  session: ChatSession,
  dataRoot: string,
  llm: LLMPort,
  write: (msg: string) => void,
): Promise<ChatLineResult> {
  if (line === "") {
    return { action: "continue" };
  }

  if (line === "/exit") {
    write("Goodbye.");
    return { action: "exit" };
  }

  if (line === "/help") {
    write([
      "Commands:",
      "  /realm <business|personal>  — switch active realm",
      "  /remember <text>            — persist a memory in the current realm",
      "  /reflect                    — distil episodic memories into semantic ones",
      "  /reindex                    — rebuild the memory search index",
      "  /capabilities               — list tools, skills, and integrations",
      "  /brief                      — show what is ready/anticipated for you right now",
      "  /feedback up|down [why]     — record feedback on the last prepared item + teach nuance",
      "  /help                       — show this message",
      "  /exit                       — end the session",
    ].join("\n"));
    return { action: "continue" };
  }

  if (line === "/capabilities") {
    const toolLines = V1_TOOLS.map((t) => `  ${t.name} — ${t.description} (${t.autonomy})`);
    const skillSlugs = listSkills(dataRoot, session.getRealm(), "durable");
    const skillLines = skillSlugs.length > 0
      ? skillSlugs.map((s) => `  ${s}`)
      : ["  (no durable skills in this realm)"];
    write([
      "Tools:",
      ...toolLines,
      "",
      "Durable skills:",
      ...skillLines,
      "",
      "Integrations: run `janus integration list --realm <realm>` to see active integrations.",
    ].join("\n"));
    return { action: "continue" };
  }

  if (line.startsWith("/realm ")) {
    const newRealm = line.slice(7).trim();
    try {
      session.setRealm(newRealm);
      write(`Switched to realm: ${session.getRealm()}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes("shared")) {
        write("'shared' is a memory-storage scope only — pick business or personal.");
      } else {
        write(`error: ${msg}`);
      }
    }
    return { action: "continue" };
  }

  if (line.startsWith("/remember ")) {
    const body = line.slice(10).trim();
    // Reuse the router-based llm instead of creating a new bare ClaudeAdapter.
    const scorer = session.getRealm() === "personal" ? new StubScorer(5) : new LlmScorer(llm);
    try {
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "chat:remember", now, () => rememberMemory({
        dataRoot,
        realm: session.getRealm(),
        body,
        mtype: "semantic",
        provenance: "user",
        now,
        scorer,
      }));
      write(result.written ? `remembered: ${result.path}` : `not written: ${result.reason}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      write(`error: ${msg}`);
    }
    return { action: "continue" };
  }

  if (line === "/reflect") {
    // Reuse the router-based llm instead of creating a new bare ClaudeAdapter.
    const scorer = new LlmScorer(llm);
    try {
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "chat:reflect", now, () => reflectMemory({
        dataRoot,
        realm: session.getRealm(),
        llm,
        now,
        scorer,
      }));
      write(`reflect: distilled ${result.distilled}, pruned ${result.pruned}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      write(`error: ${msg}`);
    }
    return { action: "continue" };
  }

  if (line === "/reindex") {
    try {
      const now = new Date().toISOString();
      const result = await withLock(dataRoot, "chat:reindex", now, async () => reindexMemory(dataRoot));
      write(`reindex: indexed ${result.indexed} records`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      write(`error: ${msg}`);
    }
    return { action: "continue" };
  }

  if (line.startsWith("/feedback ") || line === "/feedback") {
    const rest = line.startsWith("/feedback ") ? line.slice("/feedback ".length) : "";
    const [upToken, ...whyParts] = rest.trim().split(/\s+/);
    const up = upToken === "up" || upToken === "+" || upToken === "👍";
    const why = whyParts.join(" ");
    const context = session.getHistory()
      .slice(-4)
      .map((m) => `${m.role}: ${m.content}`)
      .join("\n");
    const now = new Date().toISOString();
    try {
      const r = await withLock(dataRoot, "chat:feedback", now, () =>
        learnFromFeedback({ llm, dataRoot, realm: session.getRealm(), up, why, context, now })
      );
      write(`feedback recorded (outcome: ${r.outcomeRecorded ? "yes" : "no prepared item"}, learned: ${r.learned})`);
    } catch (err) {
      write(formatCliError(err));
    }
    return { action: "continue" };
  }

  if (line === "/brief") {
    const now = new Date().toISOString();
    const b = buildBrief(dataRoot, session.getRealm(), now);
    for (const briefLine of formatBrief(b)) write(briefLine);
    if (b.items.length > 0) {
      try {
        await withLock(dataRoot, "chat:brief", now, async () =>
          recordSurfaced(dataRoot, { realm: session.getRealm(), welcome: false }, now)
        );
      } catch (err) {
        write(formatCliError(err));
      }
    }
    return { action: "continue" };
  }

  // Unknown slash command — guard before sending to LLM.
  if (line.startsWith("/")) {
    write(`unknown command: ${line.split(" ")[0]} — type /help`);
    return { action: "continue" };
  }

  // Regular message — send to Janus
  try {
    const { reply, model } = await session.send(line, new Date().toISOString());
    write(`\n[${session.getRealm()} · ${model}]\n${reply}\n`);
  } catch (err) {
    write(formatCliError(err));
  }
  return { action: "continue" };
}

// ── runChatLoop ────────────────────────────────────────────────────────────
//
// Interactive readline REPL. Drives dispatchChatLine with real stdin/stdout.

async function runChatLoop(
  session: ChatSession,
  dataRoot: string,
  llm: LLMPort,
): Promise<void> {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });

  const prompt = (): void => {
    process.stdout.write(`janus(${session.getRealm()})> `);
  };

  const write = (msg: string): void => { console.log(msg); };

  prompt();

  for await (const rawLine of rl) {
    const result = await dispatchChatLine(rawLine.trim(), session, dataRoot, llm, write);
    if (result.action === "exit") {
      rl.close();
      return;
    }
    prompt();
  }

  // Ctrl-D / stdin closed
  console.log("\nGoodbye.");
}

const isMain = isEntrypoint(import.meta.url, process.argv[1]);
if (isMain) {
  // Ledger HMAC anchor (Task 10): wire the real macOS Keychain once, only
  // for the actual CLI process (never on import) — same quarantine pattern
  // as the per-call-site `new MacKeychain()` used for credentials above.
  setLedgerKeychain(new MacKeychain());
  buildProgram().parseAsync(process.argv).catch((err: unknown) => {
    if (process.env.DEBUG) {
      console.error(err);
    } else {
      process.stderr.write(`${formatCliError(err)}\n`);
    }
    process.exit(1);
  });
}
