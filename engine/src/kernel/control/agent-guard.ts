import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { repoRoot } from "../../config/paths.js";
import type { Realm } from "../realm.js";
import { checkBudget, dayKey, loadDailySpend, type BudgetConfig } from "./budget.js";
import { loadControlConfig } from "./config.js";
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
  // Additive (Delta-2, T7): "engine-repair" scopes exactly one bash-sensitive
  // token (the engine-repo path) out of the deny list so the self-repair
  // agent can read/build the repo it is fixing. Every other sensitive token
  // (controlHome(), JANUS_CONTROL_HOME, ".janus", network egress) stays
  // denied in both modes. Default (undefined/"default") is unchanged.
  mode?: "default" | "engine-repair";
}

export type AgentToolDecision =
  | { behavior: "allow" }
  | { behavior: "deny"; message: string; interrupt?: boolean };

export const WEB_TOOLS = ["WebFetch", "WebSearch"] as const;
export const ALLOWED_BUILTIN_TOOLS =
  ["Bash", "Read", "Write", "Edit", "Glob", "Grep", "TodoWrite", "Task"] as const;

// S7 T4: the SDK's own WebFetch/WebSearch fetch and return content INSIDE the
// SDK loop, so their output never re-crosses this chokepoint and cannot be
// size-capped, secret-scanned, or quarantine-fenced (see kernel/web/fetch.ts,
// kernel/agent/quarantine.ts). They stay denied unconditionally. The only
// model-reachable web egress is this governed janus tool, itself gated a
// second time below on the operator's `webEnabled` toggle (defense in
// depth on top of the tool handler's own check in kernel/tools/web-tools.ts).
const GOVERNED_WEB_TOOL = "mcp__janus__web_fetch";
const WEB_TOOLS_DENIED_MESSAGE =
  "SDK built-in web tools stay disabled — use the governed mcp__janus__web_fetch (web.fetch) tool instead";

const PATH_ARG_KEY: Record<string, string> = {
  Read: "file_path",
  Write: "file_path",
  Edit: "file_path",
  Glob: "path",
  Grep: "path",
};

// Network-egress primitives. Bash has no single path argument, so it never
// passed through the path chokepoint (IMP-1: it was a single-layer,
// sandbox-only escape hatch). These are the obvious binaries a prompt-injected
// agent would reach for to exfiltrate or bypass the web-deny. Matched only at
// a command-token position (start-of-string or after a shell separator) to
// avoid flagging the substring inside an unrelated word. This is a
// defense-in-depth tripwire layered UNDER the SDK sandbox (which denies all
// network domains this wave), not a complete shell parser — it fails toward
// denial and is deterministic.
const BASH_NETWORK_TOOLS = ["ncat", "netcat", "curl", "wget", "telnet", "scp", "sftp", "ssh", "nc"] as const;
const BASH_NETWORK_RE = new RegExp(
  String.raw`(?:^|[\s|&;(){}` + "`" + String.raw`$<>])(?:${BASH_NETWORK_TOOLS.join("|")})\b`,
);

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

/** Sensitive tokens no bash command may reference: the control home (kill the
 *  ledger / delete PAUSE / read secrets), its env-var handle, the `.janus`
 *  root, and the engine repo (denied by default — no self-repair). Substring
 *  match on the raw command, so both a literal path and `$JANUS_CONTROL_HOME`
 *  are caught. Deterministic, fail-toward-denial. Mirrors the sandbox
 *  denyRead/denyWrite roots at the in-process chokepoint.
 *
 *  Additive (Delta-2, T7): in "engine-repair" mode the engine-repo token is
 *  the ONLY one dropped. controlHome(), JANUS_CONTROL_HOME, and ".janus"
 *  remain denied unconditionally — the self-repair agent may touch its own
 *  repo, never the control plane. */
function bashSensitiveTokens(mode?: "default" | "engine-repair"): string[] {
  const always = [controlHome(), "JANUS_CONTROL_HOME", ".janus"];
  if (mode === "engine-repair") return always;
  return [...always, join(repoRoot(), "engine")];
}

/** Bash chokepoint (IMP-1). Bash carries no `file_path`, so it never reached
 *  checkToolPaths; every high-value attack (network egress, control-plane
 *  writes, control-home secret reads, engine edits) rode a single sandbox
 *  layer. This inspects the command string in-process. Fails closed on a
 *  missing/invalid command. Returns null when the command is clean. */
function checkBashCommand(
  input: Record<string, unknown>,
  ctx: AgentGuardCtx,
  now: string,
): AgentToolDecision | null {
  const command = input.command;
  if (typeof command !== "string" || !command.trim()) {
    return denyAndLedger(ctx, now, "Bash", "bash-command", "missing or invalid Bash command");
  }

  for (const token of bashSensitiveTokens(ctx.mode)) {
    if (command.includes(token)) {
      return denyAndLedger(ctx, now, "Bash", "bash-sensitive-path", "Bash command references a protected path");
    }
  }

  if (BASH_NETWORK_RE.test(command)) {
    return denyAndLedger(ctx, now, "Bash", "bash-network", "Bash network egress is denied this wave");
  }

  return null;
}

/** S7 T4: gates the governed web tool on the operator's `webEnabled` toggle
 *  (default false). Returns a deny decision when disabled, else null (falls
 *  through — `mcp__janus__web_fetch` is then allowed via the isJanusMcp
 *  branch below, same as every other janus tool). Must run BEFORE
 *  default-deny: `mcp__janus__*` names already bypass default-deny, so this
 *  is the only place that tightens this one tool when the flag is off. */
function webDecision(ctx: AgentGuardCtx, now: string, toolName: string): AgentToolDecision | null {
  if (loadControlConfig().webEnabled) return null;
  return denyAndLedger(
    ctx,
    now,
    toolName,
    "web-disabled",
    "web is disabled — enable with: janus web enable && janus web allow <domain>",
  );
}

/**
 * The canUseTool chokepoint (D4). Runs inside the runner process; pure and
 * unit-testable. Decision order: killswitch -> budget -> web-deny (SDK
 * built-ins) -> governed-web-deny (webEnabled) -> default-deny -> path
 * chokepoint (Bash: command chokepoint) -> ledger allow.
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
    return denyAndLedger(ctx, now, toolName, "web-disabled", WEB_TOOLS_DENIED_MESSAGE);
  }

  if (toolName === GOVERNED_WEB_TOOL) {
    const webDenial = webDecision(ctx, now, toolName);
    if (webDenial) return webDenial;
  }

  const isAllowedBuiltin = (ALLOWED_BUILTIN_TOOLS as readonly string[]).includes(toolName);
  const isJanusMcp = toolName.startsWith("mcp__janus__");
  if (!isAllowedBuiltin && !isJanusMcp) {
    return denyAndLedger(ctx, now, toolName, "default-deny", `tool not allowed (approval-needed): ${toolName}`);
  }

  if (isAllowedBuiltin) {
    const pathDenial = checkToolPaths(toolName, input, ctx, now);
    if (pathDenial) return pathDenial;

    if (toolName === "Bash") {
      const bashDenial = checkBashCommand(input, ctx, now);
      if (bashDenial) return bashDenial;
    }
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
