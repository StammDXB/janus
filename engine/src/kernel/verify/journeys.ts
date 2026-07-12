// engine/src/kernel/verify/journeys.ts
// S7 T7 — tier-1 critical user journeys for `janus verify`. Each journey
// drives the REAL CLI (via the injected runCli seam — the default,
// production implementation shells out with child_process; unit tests inject
// a fake so the suite stays fast and deterministic) against a temp data root.
// No live model call: J1 passes JANUS_MODEL=fake so `janus run` resolves to
// the deterministic FakeAdapter (see defaultAdapter() in cli/janus.ts);
// J2/J3 never touch the model at all.
//
// Lean scope (per the S7 plan): the subset that needs no browser —
// cold-start, memory remember/recall, corpus rank-order. Kept intentionally
// small; a fuller journey set (reflect, protected-forget refusal, etc.) is
// out of scope for this task.
export interface CliRunResult {
  stdout: string;
  stderr: string;
  code: number;
}

export type CliRunner = (args: string[], env?: Record<string, string>) => CliRunResult;

export interface JourneyDeps {
  dataRoot: string;
  runCli: CliRunner;
}

export interface JourneyOutcome {
  id: string;
  pass: boolean;
  detail: string;
}

function fail(id: string, detail: string): JourneyOutcome {
  return { id, pass: false, detail };
}

function pass(id: string, detail: string): JourneyOutcome {
  return { id, pass: true, detail };
}

// J1 — cold start: init, boot, one task through `janus run` with the
// deterministic fake adapter. Pass: non-empty reply, a ledger row exists,
// exit 0 throughout.
export function runJourneyJ1ColdStart(deps: JourneyDeps): JourneyOutcome {
  const { dataRoot, runCli } = deps;
  const id = "J1-cold-start";

  const initRes = runCli(["init", "--data", dataRoot]);
  if (initRes.code !== 0) return fail(id, `init exited ${initRes.code}: ${initRes.stderr}`);

  const bootRes = runCli(["boot", "--data", dataRoot]);
  if (bootRes.code !== 0) return fail(id, `boot exited ${bootRes.code}: ${bootRes.stderr}`);

  const runRes = runCli(["run", "say hello", "--realm", "business", "--data", dataRoot], { JANUS_MODEL: "fake" });
  if (runRes.code !== 0) return fail(id, `run exited ${runRes.code}: ${runRes.stderr}`);
  if (!runRes.stdout.trim()) return fail(id, "run produced an empty reply");

  const ledgerRes = runCli(["ledger", "--tail", "5", "--data", dataRoot]);
  if (/\(ledger empty\)/.test(ledgerRes.stdout)) return fail(id, "no ledger row was written");

  return pass(id, "non-empty reply, ledger row present, exit 0");
}

// J2 — memory loop (lean subset): remember a fact in the business realm,
// then recall finds it verbatim.
export function runJourneyJ2MemoryLoop(deps: JourneyDeps): JourneyOutcome {
  const { dataRoot, runCli } = deps;
  const id = "J2-memory-loop";
  // Derive the canary marker from the (unique mkdtemp) data root rather than the
  // clock: kernel library code must not call Date.now(), and the data root is
  // already unique per run, so the marker stays collision-free without a clock.
  const marker = `verify-marker-${dataRoot.replace(/[^a-zA-Z0-9]/g, "").slice(-16)}`;
  const body = `janus verify J2 canary fact ${marker}`;

  const initRes = runCli(["init", "--data", dataRoot]);
  if (initRes.code !== 0) return fail(id, `init exited ${initRes.code}: ${initRes.stderr}`);

  const rememberRes = runCli(["remember", body, "--realm", "business", "--data", dataRoot]);
  if (rememberRes.code !== 0) return fail(id, `remember exited ${rememberRes.code}: ${rememberRes.stderr}`);
  if (!/^remembered:/.test(rememberRes.stdout.trim())) {
    return fail(id, `remember did not report success — got: ${rememberRes.stdout}`);
  }

  const recallRes = runCli(["recall", marker, "--realm", "business", "--data", dataRoot]);
  if (recallRes.code !== 0) return fail(id, `recall exited ${recallRes.code}: ${recallRes.stderr}`);
  if (!recallRes.stdout.includes(marker)) return fail(id, `recall did not find the remembered fact — got: ${recallRes.stdout}`);

  return pass(id, "remember -> recall round-trip found the canary fact");
}

// J3 — corpus with rank order: mount a fixture vault with documents of known
// relevance, ingest, search a multi-match query, and assert the MOST
// relevant document lands at position 0 (a presence check alone cannot
// distinguish ascending from descending bm25 ordering). Also asserts zero
// model calls occurred (budget spend unchanged), proving corpus search is
// fully deterministic.
export function runJourneyJ3CorpusRankOrder(
  deps: JourneyDeps & { vaultPath: string; query: string; expectFirstRelPath: string },
): JourneyOutcome {
  const { dataRoot, runCli, vaultPath, query, expectFirstRelPath } = deps;
  const id = "J3-corpus-rank-order";

  const initRes = runCli(["init", "--data", dataRoot]);
  if (initRes.code !== 0) return fail(id, `init exited ${initRes.code}: ${initRes.stderr}`);

  const budgetBefore = runCli(["budget", "--data", dataRoot]).stdout.trim();

  const addRes = runCli(["vault", "add", "verify-fixture", vaultPath, "--realm", "business", "--data", dataRoot]);
  if (addRes.code !== 0) return fail(id, `vault add exited ${addRes.code}: ${addRes.stderr}`);

  const ingestRes = runCli(["ingest", "--data", dataRoot]);
  if (ingestRes.code !== 0) return fail(id, `ingest exited ${ingestRes.code}: ${ingestRes.stderr}`);

  const searchRes = runCli(["corpus", "search", query, "--realm", "business", "--data", dataRoot]);
  if (searchRes.code !== 0) return fail(id, `corpus search exited ${searchRes.code}: ${searchRes.stderr}`);

  const firstLine = searchRes.stdout.split("\n").find((l) => l.trim().length > 0) ?? "";
  // Match on a path boundary, NOT a substring: "irrelevant.md".includes("relevant.md")
  // is true, so a substring check called the rank order CORRECT even when the least
  // relevant document ranked first — silently defeating the whole point of J3.
  // Hit lines render as `<vault>/<relPath>:<line>  [heading]  snippet`.
  const firstPath = firstLine.trim().split(/[\s:]/)[0] ?? "";
  const rankedFirst = firstPath === expectFirstRelPath || firstPath.endsWith(`/${expectFirstRelPath}`);
  if (!rankedFirst) {
    return fail(id, `rank order wrong — expected "${expectFirstRelPath}" first, got: ${firstLine || "(no hits)"}`);
  }

  const budgetAfter = runCli(["budget", "--data", dataRoot]).stdout.trim();
  if (budgetBefore !== budgetAfter) {
    return fail(id, `budget spend changed during a corpus-only journey (before="${budgetBefore}" after="${budgetAfter}") — a model call leaked in`);
  }

  return pass(id, `"${expectFirstRelPath}" ranked first; zero model calls (budget unchanged)`);
}
