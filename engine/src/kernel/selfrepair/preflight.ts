// engine/src/kernel/selfrepair/preflight.ts
//
// Hard gate run before any self-repair agent turn is spawned (§1.4 of the
// self-repair plan). Every check runs; ALL failures are collected and
// returned together as a refusal card — this is not a fail-fast throw, the
// operator sees every reason at once. Dist-sync + bank (check 6) is NOT
// here: it needs the orchestrator's dependencies and lands in T9.
//
// Open-proposal scan (check 5) is a deliberate stub: T8 lands the real
// HMAC-verified vault store at engineProposalsDir() == the same
// "<controlHome>/engine-proposals" directory this file scans by plain
// JSON.parse. Until T8 lands, an unparsable file here is treated as open
// (fail toward refusal, never silently skipped) rather than trusted.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { isPaused, pauseReason } from "../control/killswitch.js";
import { loadControlConfig } from "../control/config.js";
import { checkBudget, dayKey, loadDailySpend } from "../control/budget.js";
import { controlHome, engineConfigPath } from "../control/paths.js";

export interface PreflightResult {
  ok: boolean;
  refusals: string[];
  headSha?: string;
}

export interface EngineConfig {
  integrationBranch: string;
}

export class EngineConfigMissingError extends Error {
  constructor() {
    super("engine.json missing — seed { integrationBranch } before self-repair can run.");
    this.name = "EngineConfigMissingError";
  }
}

// Fail closed: absence is a refusal, never a default. The integration branch
// is never inferred from the current checkout.
export function loadEngineConfig(): EngineConfig {
  const p = engineConfigPath();
  if (!existsSync(p)) throw new EngineConfigMissingError();
  let raw: Partial<EngineConfig>;
  try {
    raw = JSON.parse(readFileSync(p, "utf8")) as Partial<EngineConfig>;
  } catch {
    throw new EngineConfigMissingError();
  }
  if (!raw.integrationBranch || typeof raw.integrationBranch !== "string") {
    throw new EngineConfigMissingError();
  }
  return { integrationBranch: raw.integrationBranch };
}

function gitOut(repoRoot: string, args: string[]): string {
  return execFileSync("git", ["-C", repoRoot, ...args], { stdio: "pipe" }).toString().trim();
}

function findOpenEngineProposalId(): string | undefined {
  const dir = join(controlHome(), "engine-proposals");
  if (!existsSync(dir)) return undefined;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    const full = join(dir, file);
    try {
      const raw = JSON.parse(readFileSync(full, "utf8")) as { id?: string; disposition?: string };
      if (raw.disposition !== "applied" && raw.disposition !== "rejected") {
        return raw.id ?? file.replace(/\.json$/, "");
      }
    } catch {
      return file.replace(/\.json$/, "");
    }
  }
  return undefined;
}

export function runPreflight(args: {
  repoRoot: string;
  maxBudgetUsd: number;
  now: string;
}): PreflightResult {
  const { repoRoot, maxBudgetUsd, now } = args;
  const refusals: string[] = [];

  if (isPaused()) {
    refusals.push(
      `Janus is paused (${pauseReason() || "no reason given"}). Resume before asking for a self-repair.`,
    );
  }

  const cfg = loadControlConfig();
  const spend = loadDailySpend(dayKey(now));
  // Real-cost headroom for the WHOLE run, not just "not already over cap":
  // spend so far + what this run is allowed to spend must fit under the cap.
  // Honor the existing per-job/daily-call/token gates (review finding #5): a
  // repair must not START a fresh agent session when the daily call or token
  // cap is already blown, even if there is still dollar headroom. Previously the
  // result was discarded and only the cost-headroom check below could refuse.
  const budget = checkBudget(cfg.budget, spend, 0);
  if (!budget.allowed) {
    refusals.push(`Self-repair blocked by the budget gate: ${budget.reason}.`);
  }
  if (spend.costUSD + maxBudgetUsd > cfg.budget.dailyCostCapUSD) {
    refusals.push(
      `Not enough budget headroom today ($${spend.costUSD.toFixed(2)} of $${cfg.budget.dailyCostCapUSD.toFixed(2)} used). Try tomorrow or raise the cap.`,
    );
  }

  let porcelain: string;
  try {
    porcelain = gitOut(repoRoot, ["status", "--porcelain"]);
  } catch {
    porcelain = "unreadable"; // fail closed — an unreadable tree is treated as dirty
  }
  if (porcelain.length > 0) {
    refusals.push("You have uncommitted changes in janus. Commit or stash them and ask me again.");
  }

  let currentBranch = "";
  try {
    currentBranch = gitOut(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  } catch {
    currentBranch = "";
  }

  let engineCfg: EngineConfig | undefined;
  try {
    engineCfg = loadEngineConfig();
  } catch {
    refusals.push("Engine self-repair is not configured (engine.json missing). Seed the integration branch first.");
  }
  if (engineCfg && currentBranch !== engineCfg.integrationBranch) {
    refusals.push(
      `HEAD is on '${currentBranch}', not the integration branch '${engineCfg.integrationBranch}'. Refusing to self-repair.`,
    );
  }

  const openProposalId = findOpenEngineProposalId();
  if (openProposalId) {
    refusals.push(`An engine proposal is already open (${openProposalId}). Approve or reject it first.`);
  }

  let headSha: string | undefined;
  try {
    headSha = gitOut(repoRoot, ["rev-parse", "HEAD"]);
  } catch {
    headSha = undefined;
  }

  return { ok: refusals.length === 0, refusals, headSha };
}
