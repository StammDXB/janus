import { withLock } from "./lock.js";
import { appendLedger } from "./ledger.js";
import { reflectMemory } from "../memory/reflect.js";
import { reindexMemory } from "../memory/index-db.js";
import { LlmScorer } from "../memory/scorer.js";
import type { LLMPort } from "../model/port.js";
import { readJob, markJobRun } from "./schedule.js";

export interface RunScheduledJobArgs {
  dataRoot: string;
  id: string;
  llm: LLMPort;   // a GOVERNED port — the caller wires killswitch + budget + ledger
  now: string;
}

export interface RunScheduledJobResult {
  ran: boolean; distilled: number; pruned: number; indexed: number;
}

// The re-invocation entry point launchd calls. Acquires the BC11 single-writer lock,
// runs reflect (the job's realm) + reindex through the GOVERNED port (so the killswitch
// + budget cap apply exactly as on the interactive path), marks the run, and ledgers it.
export async function runScheduledJob(args: RunScheduledJobArgs): Promise<RunScheduledJobResult> {
  const job = readJob(args.dataRoot, args.id);
  return withLock(args.dataRoot, `schedule:${job.id}`, args.now, async () => {
    const scorer = new LlmScorer(args.llm);
    const r = await reflectMemory({ dataRoot: args.dataRoot, realm: job.realm, llm: args.llm, now: args.now, scorer });
    const idx = reindexMemory(args.dataRoot);
    markJobRun(args.dataRoot, args.id, args.now);
    appendLedger(args.dataRoot, {
      type: "scheduled-job-run", detail: job.id, autonomyLevel: "AUTO",
      payload: { kind: job.kind, realm: job.realm, distilled: r.distilled, pruned: r.pruned, indexed: idx.indexed },
    }, args.now);
    return { ran: true, distilled: r.distilled, pruned: r.pruned, indexed: idx.indexed };
  });
}
