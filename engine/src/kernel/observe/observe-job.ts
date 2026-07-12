// engine/src/kernel/observe/observe-job.ts
// Turns mined project digests into gated episodic memories. Zero model
// calls anywhere in this path (mining is deterministic, StubScorer is a
// fixed importance, no LLM is invoked) — this is why the whole job is safe
// to run inside the scheduler's withLock: the never-hold-the-lock-across-a-
// model-call rule is satisfied by construction, not by care at the call
// site. Overflow past OBSERVE_MAX_MEMORIES is never silently dropped: the
// count is named in the observe-run ledger payload.
import { homedir } from "node:os";
import { join } from "node:path";
import type { Realm } from "../realm.js";
import { mineTranscriptDir, summarizeByProject, renderDigestBody, type ObservedSession, type ProjectCommits } from "./miner.js";
import { rememberMemory } from "../memory/remember.js";
import { StubScorer } from "../memory/scorer.js";
import { reindexMemory } from "../memory/index-db.js";
import { appendLedger } from "../control/ledger.js";
import type { GitLogPort } from "./gitlog.js";
import { RealGitLog } from "./gitlog.js";

export const OBSERVE_MAX_MEMORIES = 10;

const WINDOW_MS = 24 * 60 * 60 * 1000;
const DIGEST_IMPORTANCE = 6; // fixed — no model call per digest

/** Production-path default. Every test injects a tmp fixture dir instead —
 *  this function is only ever reached from the real CLI/scheduler wiring. */
export function defaultObserveSourceDir(): string {
  return join(homedir(), ".claude", "projects");
}

export interface RunObserveJobArgs {
  dataRoot: string;
  realm: Realm;
  sourceDir: string;
  now: string;
  gitLog?: GitLogPort;
}

export interface ObserveResult {
  sessions: number;
  digests: number;
  written: number;
  capped: number;
}

export async function runObserveJob(args: RunObserveJobArgs): Promise<ObserveResult> {
  const { dataRoot, realm, sourceDir, now } = args;
  const gitLog = args.gitLog ?? new RealGitLog();
  const windowStart = new Date(Date.parse(now) - WINDOW_MS).toISOString();

  const sessions = mineTranscriptDir(sourceDir, windowStart, now);
  const commits = collectCommits(sessions, gitLog, windowStart, now);
  const digests = summarizeByProject(sessions, commits);
  const taken = [...digests].sort((a, b) => Date.parse(b.end) - Date.parse(a.end)).slice(0, OBSERVE_MAX_MEMORIES);
  const capped = digests.length - taken.length;

  const written = await writeDigests(dataRoot, realm, taken, now);
  reindexMemory(dataRoot);

  const result: ObserveResult = { sessions: sessions.length, digests: digests.length, written, capped };
  appendLedger(
    {
      type: "observe-run",
      detail: `${realm}: ${written}/${digests.length} digests (capped ${capped})`,
      autonomyLevel: "AUTO",
      payload: { realm, sessions: result.sessions, digests: result.digests, written, capped, sourceDir },
    },
    now,
  );

  return result;
}

function collectCommits(sessions: ObservedSession[], gitLog: GitLogPort, since: string, until: string): ProjectCommits[] {
  const cwds = [...new Set(sessions.map((s) => s.cwd).filter((c): c is string => c !== null))];
  return cwds.map((cwd) => ({ cwd, subjects: gitLog.subjects(cwd, since, until) }));
}

async function writeDigests(
  dataRoot: string,
  realm: Realm,
  digests: ReturnType<typeof summarizeByProject>,
  now: string,
): Promise<number> {
  let written = 0;
  for (const d of digests) {
    const result = await rememberMemory({
      dataRoot,
      realm,
      body: renderDigestBody(d),
      mtype: "episodic",
      provenance: "agent",
      tags: ["observed", "claude-code"],
      tier: "recall",
      now,
      scorer: new StubScorer(DIGEST_IMPORTANCE),
      skipReindex: true,
    });
    if (result.written) written += 1;
  }
  return written;
}
