import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { repoRoot } from "../../config/paths.js";
import type { Realm } from "../realm.js";
import { checkBudget, dayKey, loadDailySpend, type BudgetConfig } from "./budget.js";
import { isPaused } from "./killswitch.js";
import { appendLedger } from "./ledger.js";
import { controlHome } from "./paths.js";

export interface AgentGuardCtx {
  jobId: string;
  realm: Realm;
  cwd: string;
  writableRoots: string[];
  budget: BudgetConfig;
  clock: () => string;
  counter: { toolCalls: number }; // per-session, owned by the runner — mutated by design (D4)
}

export type AgentToolDecision =
  | { behavior: "allow" }
  | { behavior: "deny"; message: string; interrupt?: boolean };

export const WEB_TOOLS = ["WebFetch", "WebSearch"] as const;
export const ALLOWED_BUILTIN_TOOLS =
  ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "TodoWrite", "Task"] as const;

const PATH_ARG_KEY: Record<string, string> = {
  Read: "file_path",
  Write: "file_path",
  Edit: "file_path",
  Glob: "path",
  Grep: "path",
};

export class WorkDirRejectedError extends Error {
  constructor(reason: string) {
    super(`Work directory rejected: ${reason}`);
    this.name = "WorkDirRejectedError";
  }
}

/** Realpath if the path exists on disk, else a plain resolve. Used to compare
 *  a caller-supplied path against a canonical root that itself might be
 *  behind a symlink (e.g. macOS /tmp -> /private/tmp). */
function safeRealpath(p: string): string {
  return existsSync(p) ? realpathSync(p) : resolve(p);
}

function isUnder(candidate: string, root: string): boolean {
  return candidate === root || candidate.startsWith(root + "/");
}

function denyAndLedger(
  ctx: AgentGuardCtx,
  now: string,
  toolName: string,
  reason: string,
  message: string,
  interrupt = false,
): AgentToolDecision {
  appendLedger(
    {
      type: "agent-tool-denied",
      detail: `${toolName}: ${message}`,
      payload: { jobId: ctx.jobId, tool: toolName, reason },
    },
    now,
  );
  return { behavior: "deny", message, interrupt };
}

/** Path chokepoint (known past CRITICAL): resolves the tool's path argument
 *  and denies control-home access outright, plus any write outside cwd/writableRoots.
 *  Fails closed on missing/unresolvable paths. Returns null when the tool has
 *  no path argument to check, or the path passes. */
function checkToolPaths(
  toolName: string,
  input: Record<string, unknown>,
  ctx: AgentGuardCtx,
  now: string,
): AgentToolDecision | null {
  const key = PATH_ARG_KEY[toolName];
  if (!key) return null;

  const raw = input[key];
  if (typeof raw !== "string" || !raw) {
    return denyAndLedger(ctx, now, toolName, "path", "missing or invalid path argument");
  }

  let resolved: string;
  try {
    resolved = safeRealpath(raw);
  } catch {
    return denyAndLedger(ctx, now, toolName, "path", "unresolvable path");
  }

  if (isUnder(resolved, safeRealpath(controlHome()))) {
    return denyAndLedger(ctx, now, toolName, "path", "control-plane path denied");
  }

  const isWrite = toolName === "Write" || toolName === "Edit";
  if (isWrite) {
    const allowedRoots = [ctx.cwd, ...ctx.writableRoots].map(safeRealpath);
    if (!allowedRoots.some((root) => isUnder(resolved, root))) {
      return denyAndLedger(ctx, now, toolName, "path", "write path outside cwd/writableRoots");
    }
  }

  return null;
}

/**
 * The canUseTool chokepoint (D4). Runs inside the runner process; pure and
 * unit-testable. Decision order: killswitch -> budget -> web-deny ->
 * default-deny -> path chokepoint -> ledger allow.
 */
export function decideToolUse(
  toolName: string,
  input: Record<string, unknown>,
  ctx: AgentGuardCtx,
): AgentToolDecision {
  const now = ctx.clock();

  if (isPaused()) {
    return denyAndLedger(ctx, now, toolName, "killswitch", "Janus is paused (killswitch engaged)", true);
  }

  const daily = loadDailySpend(dayKey(now));
  const budgetCheck = checkBudget(ctx.budget, daily, ctx.counter.toolCalls);
  if (!budgetCheck.allowed) {
    return denyAndLedger(ctx, now, toolName, "budget", budgetCheck.reason);
  }

  if ((WEB_TOOLS as readonly string[]).includes(toolName)) {
    return denyAndLedger(ctx, now, toolName, "web-disabled", "web tools are disabled this wave (S7)");
  }

  const isAllowedBuiltin = (ALLOWED_BUILTIN_TOOLS as readonly string[]).includes(toolName);
  const isJanusMcp = toolName.startsWith("mcp__janus__");
  if (!isAllowedBuiltin && !isJanusMcp) {
    return denyAndLedger(ctx, now, toolName, "default-deny", `tool not allowed (approval-needed): ${toolName}`);
  }

  if (isAllowedBuiltin) {
    const pathDenial = checkToolPaths(toolName, input, ctx, now);
    if (pathDenial) return pathDenial;
  }

  appendLedger({ type: "agent-tool", detail: toolName, payload: { jobId: ctx.jobId, tool: toolName } }, now);
  ctx.counter.toolCalls += 1;
  return { behavior: "allow" };
}

/**
 * Scoped work dir (D7). Fail-closed: must exist, be a directory, resolve via
 * realpath; refuses homedir() itself, ~/.janus, controlHome(), and the
 * engine repo dir (no self-repair this wave). Returns the resolved path.
 */
export function validateWorkDir(cwd: string): string {
  if (!existsSync(cwd)) throw new WorkDirRejectedError(`does not exist: ${cwd}`);
  if (!statSync(cwd).isDirectory()) throw new WorkDirRejectedError(`not a directory: ${cwd}`);

  const resolved = realpathSync(cwd);
  const home = homedir();

  if (resolved === home) throw new WorkDirRejectedError("refuses homedir() itself");

  const janusHome = join(home, ".janus");
  if (isUnder(resolved, janusHome)) throw new WorkDirRejectedError("inside ~/.janus");

  if (isUnder(resolved, safeRealpath(controlHome()))) {
    throw new WorkDirRejectedError("inside control home");
  }

  const engineDir = safeRealpath(join(repoRoot(), "engine"));
  if (isUnder(resolved, engineDir)) {
    throw new WorkDirRejectedError("inside engine repo (self-repair not allowed this wave)");
  }

  return resolved;
}
