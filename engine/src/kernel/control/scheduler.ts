import { withLock } from "./lock.js";
import { appendLedger } from "./ledger.js";
import { reflectMemory } from "../memory/reflect.js";
import { reindexMemory } from "../memory/index-db.js";
import { LlmScorer } from "../memory/scorer.js";
import type { LLMPort } from "../model/port.js";
import type { Realm } from "../realm.js";
import { readJob, markJobRun, type JobKind } from "./schedule.js";
import { runObserveJob, defaultObserveSourceDir, type ObserveResult } from "../observe/observe-job.js";
import type { GitLogPort } from "../observe/gitlog.js";
import { runAnticipateJob, type AnticipateJobResult } from "../anticipation/anticipate-job.js";

export interface RunScheduledJobDeps {
  observeSourceDirOverride?: string;
  gitLog?: GitLogPort;
}

export interface RunScheduledJobArgs {
  dataRoot: string;
  id: string;
  llm: LLMPort;   // a GOVERNED port — the caller wires killswitch + budget + ledger
  now: string;
  deps?: RunScheduledJobDeps;
}

export interface RunScheduledJobResult {
  ran: boolean;
  kind: JobKind;
  distilled?: number; pruned?: number; indexed?: number;   // reflect-reindex
  observed?: ObserveResult;                                 // observe
  anticipated?: AnticipateJobResult;                        // anticipate
}

// The re-invocation entry point launchd calls. Acquires the BC11 single-writer lock,
// dispatches on job.kind through the GOVERNED port (so the killswitch + budget cap
// apply exactly as on the interactive path), marks the run, and ledgers it. Every
// arm runs inside the same withLock — observe is safe there because it makes zero
// model calls by construction (see observe-job.ts); anticipate re-asserts the
// business-only realm wall at run (not just at register) before calling out.
export async function runScheduledJob(args: RunScheduledJobArgs): Promise<RunScheduledJobResult> {
  const job = readJob(args.dataRoot, args.id);
  return withLock(args.dataRoot, `schedule:${job.id}`, args.now, async () => {
    const result = await runJobByKind(args, job.kind, job.realm);
    markJobRun(args.dataRoot, args.id, args.now);
    appendLedger({
      type: "scheduled-job-run", detail: job.id, autonomyLevel: "AUTO",
      payload: { kind: job.kind, realm: job.realm, ...ledgerCounts(result) },
    }, args.now);
    return result;
  });
}

async function runJobByKind(args: RunScheduledJobArgs, kind: JobKind, realm: Realm): Promise<RunScheduledJobResult> {
  if (kind === "reflect-reindex") return runReflectReindex(args, realm);
  if (kind === "observe") return runObserve(args, realm);
  return runAnticipate(args, realm);
}

async function runReflectReindex(args: RunScheduledJobArgs, realm: Realm): Promise<RunScheduledJobResult> {
  const scorer = new LlmScorer(args.llm);
  const r = await reflectMemory({ dataRoot: args.dataRoot, realm, llm: args.llm, now: args.now, scorer });
  const idx = reindexMemory(args.dataRoot);
  return { ran: true, kind: "reflect-reindex", distilled: r.distilled, pruned: r.pruned, indexed: idx.indexed };
}

async function runObserve(args: RunScheduledJobArgs, realm: Realm): Promise<RunScheduledJobResult> {
  const job = readJob(args.dataRoot, args.id);
  const sourceDir = args.deps?.observeSourceDirOverride ?? job.params?.sourceDir ?? defaultObserveSourceDir();
  const observed = await runObserveJob({
    dataRoot: args.dataRoot, realm, sourceDir, now: args.now, gitLog: args.deps?.gitLog,
  });
  return { ran: true, kind: "observe", observed };
}

async function runAnticipate(args: RunScheduledJobArgs, realm: Realm): Promise<RunScheduledJobResult> {
  const anticipated = await runAnticipateJob({ llm: args.llm, dataRoot: args.dataRoot, realm, now: args.now });
  return { ran: true, kind: "anticipate", anticipated };
}

function ledgerCounts(result: RunScheduledJobResult): Record<string, unknown> {
  if (result.kind === "reflect-reindex") {
    return { distilled: result.distilled, pruned: result.pruned, indexed: result.indexed };
  }
  if (result.kind === "observe") {
    return {
      sessions: result.observed?.sessions, digests: result.observed?.digests,
      written: result.observed?.written, capped: result.observed?.capped,
    };
  }
  if (result.kind === "anticipate") {
    return {
      predicted: result.anticipated?.predicted, preparedOutboxId: result.anticipated?.preparedOutboxId,
      briefPosted: result.anticipated?.briefPosted, skipReason: result.anticipated?.skipReason,
    };
  }
  return {};
}
