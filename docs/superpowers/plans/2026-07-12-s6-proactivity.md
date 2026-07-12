# S6 Proactivity — TDD Plan (observe + anticipate jobs, outcome loop, morning brief, silence discipline)

Repo: `/Users/lucasstamm/janus`, branch `feat/janus-alive`. All paths below are absolute. Suite is currently 1133 green; it only goes up. Every task: write the failing test, run it, paste the real failure, minimal impl, green, commit.

## Ground truth verified before planning

1. **Transcript schema** (read from a real file, `/Users/lucasstamm/.claude/projects/-Users-lucasstamm/47626259-*.jsonl`):
   - `{"type":"ai-title","aiTitle":"Build passive income model for Bravura","sessionId":"…"}` — ai-title records have **no timestamp, no cwd** (repeated several times per file; take the last one).
   - `type:"user"` / `type:"assistant"` records carry `cwd`, `gitBranch`, `timestamp` (ISO UTC), `sessionId`, `message`.
   - Other record types to skip: `queue-operation`, `last-prompt`, attachment-only lines. Some `message.content` is an array, some a string — the miner never reads message bodies in v1, only envelope fields, so this doesn't matter.
   - So: **title comes from ai-title records; time/place come from user/assistant records.** One session = one `.jsonl` file.
2. `control/schedule.ts` — `JobKind = "reflect-reindex"` only; `registerJob` validates hour/minute/actionClass but **not kind** (any string passes at runtime). `scheduler.ts:runScheduledJob` unconditionally runs reflect+reindex inside `withLock`, through the caller's governed port, then `markJobRun` + ledgers `scheduled-job-run`.
3. `usermodel/anticipate.ts:runAnticipation` is complete (update → predict → prepare-top-need → `recordAnticipationRun`). Its only caller is CLI `janus anticipate` (janus.ts:1394). `predict.ts` already secret-floors and ledgers per-need with a `predictionId` that **equals** the UserModel entry id (unified namespace, update.ts Phase A rescoring is live).
4. `usermodel/outcome.ts:recordApprovalOutcome(dataRoot, realm, outboxId, now)` matches the last `ANTICIPATION_PREPARED` ledger event by `payload.outboxId`, derives `leadMs` from `payload.preparedAt`, and records an accepted outcome against `payload.predictionId`. It is called from the **panel feedback action only** (panel/actions.ts:191). The CLI `janus outbox approve` (janus.ts:662-676) does **not** call it — that is the dormant loop.
5. `buildBrief` (usermodel/brief.ts) already assembles tray (draft outbox items) + predictions (conf ≥ 0.6, max 5). The flight deck (`renderAnticipation`, render-live.ts:118) fills from it automatically via `gatherPanelData`. `renderTruthStrip` (render-live.ts:172) currently shows only killswitch + budget — no "waiting for you" count.
6. `chat-store.ts:createThread` sets the created thread active; the panel hydrates the active thread — so an assistant-first message appended to a fresh thread **is** Janus speaking first when the panel is opened.
7. Metrics: `computeMetrics.silence = welcome/surfaced`, where `ANTICIPATION_SURFACED` is currently recorded **only** by the panel feedback action (welcome=up). `buildAnticipationResults` only asserts non-null scores; `saveBaseline` runs only on `--update-baseline`. So new job kinds cannot move the live baseline by themselves.
8. `launchd.ts:renderLaunchdPlist` uses `StartCalendarInterval` (LOCAL time). launchd's documented behavior for `StartCalendarInterval` is that jobs missed while asleep fire once, coalesced, on wake — the missed-interval requirement is satisfied by the existing plumbing; no new code, just a comment + doc note.
9. Test isolation: `engine/test/setup.ts` repoints `JANUS_CONTROL_HOME` at a tmp dir per test with an `InMemoryKeychain`. CLI tests drive `buildProgram().parseAsync(["node","janus",...args])` (control-cli.test.ts pattern). Eval fixtures use `withFixture` (cases.ts).

## Locked decisions (the questions the brief asked me to answer)

**D1 — Observe miner.** Fully deterministic, **zero model calls** in this wave (the semantic pass is explicitly out of scope). Window = rolling `[now − 24h, now]` (no timezone math; idempotence via body-level dedup, below). Pipeline: pre-filter session files by `statSync().mtimeMs >= windowStart` (never parse the whole 1.1GB corpus) → parse line-by-line with per-line `try/catch JSON.parse` (skip malformed) → per session extract `{sessionId, title (last aiTitle), cwd, gitBranch (first user/assistant record carrying them), start/end (min/max in-window timestamps), userPrompts}`; drop sessions with no in-window user/assistant timestamp → **containsSecret floor at extraction**: any title/branch/commit-subject that trips `containsSecret` is dropped before it enters any struct (and `rememberMemory → gateMemoryWrite` re-checks the rendered body — defense in depth) → group by `cwd` into one **ProjectDigest** per project, enriched with git commit subjects for the window via an injectable `GitLogPort` (real impl: `git -C <cwd> log --since --until --pretty=%s`, `[]` on any error/non-repo) → each digest becomes ONE gated episodic memory via `rememberMemory` with `StubScorer(6)` (same pattern as episode.ts — no model call), `tier:"recall"`, `skipReindex:true`, one `reindexMemory` at the end. **Cap: `OBSERVE_MAX_MEMORIES = 10` digests/run**, newest-`end` first; overflow count is named in the ledger (`observe-run` payload `{sessions, digests, written, capped, sourceDir}`). Because the unit is a per-project digest of ONE day, a first run writes ≤10 small, hand-reviewable memories — never hundreds; there is no historical backfill in this wave. Dedup on re-run: identical digest body → `rememberMemory` returns `duplicate`. **Lock discipline:** the whole observe job runs inside the scheduler's `withLock`, which is safe precisely because observe makes zero model calls — the never-hold-lock-across-a-model-call rule is satisfied by construction, and stated in the module header. **Source dir:** `job.params?.sourceDir ?? join(homedir(), ".claude", "projects")`; the default is only ever resolved on the production path — every test passes a tmp fixture dir; no test may touch the real `~/.claude` (setup.ts already walls the control home; the observe tests build fixtures under `tmpdir()`). Path hygiene: the miner only ever reads `<sourceDir>/<subdir>/<file>.jsonl` names obtained from `readdirSync` — no path is ever constructed from record *content* (sessionId is data, never a path segment).

**D2 — Scheduler switch + launchd.** `JobKind = "reflect-reindex" | "observe" | "anticipate"`, with **runtime fail-closed validation** in `registerJob` (unknown kind throws; `anticipate` additionally requires `realm === "business"` — business-only is enforced at registration AND at run). `runScheduledJob` switches on `job.kind` inside the existing `withLock`; reflect-reindex path stays byte-equivalent. The governed port is unchanged: launchd fires `janus schedule run <id>`, which already builds `buildGuardedPort(dataRoot, () => job.realm, "schedule:<id>")` — killswitch/budget/ledger and the task-class router (predict/prepare/curate are existing TaskClasses) apply exactly as on the interactive path, and the model pin audit survives untouched. Outbox-only is inherited: `prepareDeliverable → draftToOutbox` writes a `status:"draft"` file; nothing in this wave sends, spends, or deletes. Schedule: `observe-daily` at 08:40 local, `anticipate-daily` at 09:00 local (Dubai = the Mac's local TZ; `StartCalendarInterval` is local time), so the brief consumes fresh observations. Missed-interval-on-wake is native launchd `StartCalendarInterval` behavior — documented with a comment in launchd.ts, no code.

**D3 — Outcome capture.** Two callers close the loop: (a) **CLI `janus outbox approve`** — after `approveOutboxItem` succeeds, call `recordApprovalOutcome(dataRoot, realm, id, now)` (already ledger-matched by `payload.outboxId`; returns the `predictionId` or null for non-anticipated drafts — null is fine and silent); (b) the panel feedback action already calls it (verified, actions.ts:191) — no change needed there. Self-correction chain, all existing code: `ANTICIPATION_PREPARED.payload.predictionId` === UserModel prediction-entry id (unified namespace, predict.ts:159) → `recordOutcome` → next `updateUserModel` Phase A `applyOutcomes` rescores the entry (hit: confidence ↑, miss: ↓, 3-miss auto-retire) → `computeMetrics` acceptance/readiness move → the ratchet has real numbers to grade. The new wire (a) is what makes the first real outcome ever get recorded.

**D4 — Brief-to-thread + flight deck + waiting-for-you.** The anticipate job, after `runAnticipation`, calls `buildBrief` and — if the governor says post — creates a **fresh thread** (`createThread`, which sets it active) and appends ONE assistant message (`appendTurn`, role "assistant") rendering the brief: Janus's message is the first of the day and the panel opens on it. Ledger `brief-posted {realm, threadId, items}`; on skip, `brief-skipped {realm, reason}` (never silent). The flight deck needs **no new plumbing**: `gatherPanelData → buildBrief` already reads the outbox drafts and prediction entries the job just produced. The truth strip gets a `waiting for you: N` chip (N = tray items in `d.anticipation`), rendered only when N > 0.

**D5 — Silence discipline.** `decideBriefPost` rule, evaluated in order: (1) `brief.items.length === 0` → skip `"empty-brief"` — **this is the passing quiet-day test**, asserted in unit tests AND as an additive eval case; (2) daily cap: any `brief-posted` ledger event for this realm with `dayKey(e.ts) === dayKey(now)` → skip `"daily-cap"` (at most 1 push/day, and re-fires after wake can't double-post); (3) circuit breaker on the **existing** `metrics.silence`: if `silence !== null && counts.surfaced >= 4 && silence < 0.5` → skip `"silence-breaker"`. Low-confidence content can't reach the brief: `buildBrief` already floors predictions at 0.6 and tray items are the single prepared top-need. Deliberately, **posting a brief does NOT record `ANTICIPATION_SURFACED`** — surfaced/welcome stays judgment-tied (recorded by the feedback action as today), so the silence metric's semantics and every existing metrics/eval test stay byte-identical, and the push cap is counted by `brief-posted` events instead.

**D6 — Eval stays PASS, no live-baseline auto-touch.** `saveBaseline` only runs under `--update-baseline`, which this wave never invokes; `buildAnticipationResults` only emits non-null metrics, and D5 keeps surfaced-semantics unchanged, so no existing floor moves. Two **new deterministic eval cases are added additively** with their ids seeded into `engine/eval/baseline.json` at value **1** in the same commit (new keys only — no existing key is edited, the ratchet only ever gains floors; seeding at 1 also keeps `coverageRatio` at 100% so the panel coverage card and `janus eval` verdict stay PASS). Done-check runs the real `janus eval` and pastes `VERDICT: PASS`.

---

## Tasks

Conventions for every task: run tests from `/Users/lucasstamm/janus` with `npm test` (or the single file via `npx vitest run engine/test/<file> --root engine` — check `engine/package.json` scripts and use whatever `npm test` actually invokes for single-file mode). Kernel purity (`now` as param, no `Date.now()` in kernel), immutability, functions <50 lines, files <800, no `console.log` in kernel (ledger instead). If the gateguard PreToolUse hook blocks a NEW file write, acknowledge and retry once.

---

### T1 — Job kinds: `observe` + `anticipate`, fail-closed validation

**Goal:** `JobKind` union grows; `registerJob` rejects unknown kinds and personal-realm anticipate; jobs can carry `params.sourceDir`.

**Failing test first:** `engine/test/control-schedule-kinds.test.ts`

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerJob, readJob, type ScheduledJob } from "../src/kernel/control/schedule.js";

const NOW = "2026-07-12T04:00:00.000Z";
const base = { cadence: "daily@08:40", hour: 8, minute: 40, actionClass: "AUTO" as const, createdAt: NOW };
let dataRoot: string;
beforeEach(() => { dataRoot = mkdtempSync(join(tmpdir(), "janus-schedkinds-")); });

it("registers an observe job with params.sourceDir and reads it back", () => {
  const job: ScheduledJob = { ...base, id: "observe-daily", kind: "observe", realm: "business", params: { sourceDir: "/tmp/fixture" } };
  registerJob(dataRoot, job);
  const r = readJob(dataRoot, "observe-daily");
  expect(r.kind).toBe("observe");
  expect(r.params?.sourceDir).toBe("/tmp/fixture");
});

it("fails closed on an unknown job kind", () => {
  expect(() => registerJob(dataRoot, { ...base, id: "x", kind: "exfiltrate" as never, realm: "business" }))
    .toThrow(/invalid job kind/);
});

it("refuses a personal-realm anticipate job (business-only wave)", () => {
  expect(() => registerJob(dataRoot, { ...base, id: "ant", kind: "anticipate", realm: "personal" }))
    .toThrow(/anticipate .*business/);
});
```

Why RED today: test 1 fails at transform/type level and — decisive at runtime — tests 2 and 3 fail because `registerJob` has **no kind validation** (nothing throws).

**Files:** `engine/src/kernel/control/schedule.ts` only.
**Interfaces:**

```ts
export type JobKind = "reflect-reindex" | "observe" | "anticipate";
const JOB_KINDS: readonly JobKind[] = ["reflect-reindex", "observe", "anticipate"];
export interface ScheduledJob { /* existing fields */; params?: { sourceDir?: string } }
// in registerJob, after the actionClass check:
//   if (!JOB_KINDS.includes(job.kind)) throw new Error(`invalid job kind: ${job.kind}`);
//   if (job.kind === "anticipate" && job.realm !== "business") throw new Error(`anticipate jobs are business-only, got "${job.realm}"`);
```

**Commit:** `feat(schedule): observe + anticipate job kinds, fail-closed kind/realm validation`
**Done:** `npm test` → all green, count > 1133; paste the vitest summary line.

---

### T2 — Deterministic transcript miner (fixture-only)

**Goal:** pure extraction over a transcript dir: sessions in a rolling window, secret-floored, grouped into per-project digests.

**Failing test first:** `engine/test/observe-miner.test.ts` — builds a fixture under `tmpdir()` (NEVER the real `~/.claude`):

```ts
// fixture: <src>/proj-a/s1.jsonl  and  <src>/proj-a/s2.jsonl
// s1.jsonl lines (exactly the real schema):
//   {"type":"ai-title","aiTitle":"Fix Nara booking pipeline","sessionId":"s1"}
//   {"type":"user","cwd":"/Users/lucasstamm/nara","gitBranch":"main","timestamp":"2026-07-11T09:00:00.000Z","sessionId":"s1","message":{"role":"user","content":"..."}}
//   {"type":"assistant","cwd":"/Users/lucasstamm/nara","gitBranch":"main","timestamp":"2026-07-11T10:30:00.000Z","sessionId":"s1","message":{"role":"assistant","content":[]}}
//   {"type":"queue-operation","operation":"enqueue","timestamp":"2026-07-11T09:00:00.000Z","sessionId":"s1"}
//   {"this is not json
// s2.jsonl: ai-title containing "sk-FAKEKEY0123456789abcd" + one user record inside the window
// s3.jsonl (proj-b): records timestamped 2026-07-05 (outside window)

const sessions = mineTranscriptDir(src, "2026-07-11T05:00:00.000Z", "2026-07-12T05:00:00.000Z");
expect(sessions).toHaveLength(2);                       // s3 excluded (out of window)
const s1 = sessions.find((s) => s.sessionId === "s1")!;
expect(s1.title).toBe("Fix Nara booking pipeline");
expect(s1.cwd).toBe("/Users/lucasstamm/nara");
expect(s1.gitBranch).toBe("main");
expect(s1.start).toBe("2026-07-11T09:00:00.000Z");
expect(s1.end).toBe("2026-07-11T10:30:00.000Z");
expect(s1.userPrompts).toBe(1);
const s2 = sessions.find((s) => s.sessionId === "s2")!;
expect(s2.title).toBeNull();                            // secret-floored at extraction

const digests = summarizeByProject(sessions, [{ cwd: "/Users/lucasstamm/nara", subjects: ["fix(nara): rates"] }]);
expect(digests).toHaveLength(1);
expect(digests[0].titles).toEqual(["Fix Nara booking pipeline"]);
expect(digests[0].commits).toEqual(["fix(nara): rates"]);
expect(renderDigestBody(digests[0])).toContain("Fix Nara booking pipeline");
expect(renderDigestBody(digests[0])).not.toContain("sk-");
```

Also: a malformed-JSON line is skipped without throwing; file-mtime prefilter is covered implicitly (set an old `utimesSync` on s3's file and assert it was never parsed — optional; the window filter is the behavior that matters).

Why RED: `Failed to resolve import "../src/kernel/observe/miner.js"` — module does not exist.

**Files (new):** `engine/src/kernel/observe/miner.ts` (~200 lines).
**Interfaces:**

```ts
export interface ObservedSession {
  sessionId: string; title: string | null; cwd: string | null; gitBranch: string | null;
  start: string; end: string; userPrompts: number;
}
export interface ProjectCommits { cwd: string; subjects: string[] }
export interface ProjectDigest {
  cwd: string; branches: string[]; titles: string[]; sessions: number;
  userPrompts: number; start: string; end: string; commits: string[];
}
export function mineTranscriptDir(sourceDir: string, windowStartIso: string, windowEndIso: string): ObservedSession[];
export function summarizeByProject(sessions: ObservedSession[], commits: ProjectCommits[]): ProjectDigest[];
export function renderDigestBody(d: ProjectDigest): string; // deterministic; e.g. "Observed (Claude Code) — /Users/…/nara [main]: 1 session, 1 prompt, 09:00–10:30 UTC. Worked on: Fix Nara booking pipeline. Commits: fix(nara): rates"
```

Implementation notes: `readdirSync(sourceDir)` → subdirs → `.jsonl` files; skip files with `mtimeMs < Date.parse(windowStartIso)`; `readFileSync` + split("\n") + per-line try/catch parse; sessionId from the filename stem is the fallback if records lack it; every candidate string (`aiTitle`, `gitBranch`, commit subject) passes `containsSecret` (memory/gate.js) or is dropped (field → null / item removed). No fs writes. No paths built from record content.

**Commit:** `feat(observe): deterministic transcript miner over Claude Code session files`
**Done:** `npm test` green, count rises; paste summary.

---

### T3 — Observe job: gated episodic digests, cap, ledger

**Goal:** `runObserveJob` turns digests into ≤10 gated episodic memories + one `observe-run` ledger event; zero model calls.

**Failing test first:** `engine/test/observe-job.test.ts`

```ts
// fixture dir as in T2 but with 12 distinct project subdirs (12 digests)
const fakeGit: GitLogPort = { subjects: () => ["feat: x"] };
const res = await runObserveJob({ dataRoot, realm: "business", sourceDir: src, now: NOW, gitLog: fakeGit });
expect(res.digests).toBe(12);
expect(res.written).toBe(10);                    // OBSERVE_MAX_MEMORIES cap
expect(res.capped).toBe(2);
const files = listMemoryFiles(dataRoot, "business", "recall");
expect(files.length).toBe(10);
for (const f of files) expect(readFileSync(f, "utf8")).not.toContain("sk-");   // secret floor held
const run = readLedger().find((e) => e.type === "observe-run")!;
expect(run.payload).toMatchObject({ realm: "business", digests: 12, written: 10, capped: 2 });
// idempotence: second run writes nothing new (duplicate bodies)
const res2 = await runObserveJob({ dataRoot, realm: "business", sourceDir: src, now: NOW, gitLog: fakeGit });
expect(res2.written).toBe(0);
```

Why RED: `Failed to resolve import "../src/kernel/observe/observe-job.js"`.

**Files (new):** `engine/src/kernel/observe/observe-job.ts` (~120 lines), `engine/src/kernel/observe/gitlog.ts` (~30 lines: `GitLogPort` + `RealGitLog` with `execFileSync("git", ["-C", repoDir, "log", "--since=<iso>", "--until=<iso>", "--pretty=%s"])`, try/catch → `[]`).
**Interfaces:**

```ts
export const OBSERVE_MAX_MEMORIES = 10;
export function defaultObserveSourceDir(): string; // join(homedir(), ".claude", "projects") — production path only; tests always inject
export interface RunObserveJobArgs { dataRoot: string; realm: Realm; sourceDir: string; now: string; gitLog?: GitLogPort }
export interface ObserveResult { sessions: number; digests: number; written: number; capped: number }
export async function runObserveJob(args: RunObserveJobArgs): Promise<ObserveResult>;
```

Flow: window = `[now − 86_400_000, now]` → `mineTranscriptDir` → collect commits per distinct cwd via `gitLog ?? new RealGitLog()` → `summarizeByProject` → sort digests by `end` desc, take `OBSERVE_MAX_MEMORIES` → for each, `rememberMemory({ dataRoot, realm, body: renderDigestBody(d), mtype: "episodic", provenance: "agent", tags: ["observed", "claude-code"], tier: "recall", now, scorer: new StubScorer(6), skipReindex: true })` → one `reindexMemory(dataRoot)` → `appendLedger({ type: "observe-run", detail: `${realm}: ${written}/${digests} digests (capped ${capped})`, autonomyLevel: "AUTO", payload: { realm, sessions, digests, written, capped, sourceDir } }, now)`. Header comment states the no-model-call invariant (why it's lock-safe) and that the cap is named in the ledger.

**Commit:** `feat(observe): observe job — gated episodic project digests, 10/run cap, ledger`
**Done:** `npm test` green, count rises; paste summary.

---

### T4 — Scheduler dispatches on `job.kind`

**Goal:** `runScheduledJob` switches on kind; reflect path unchanged; observe/anticipate wired; result + `scheduled-job-run` payload carry the kind.

**Failing test first:** `engine/test/control-scheduler-kinds.test.ts`

```ts
registerJob(dataRoot, { ...base, id: "obs", kind: "observe", realm: "business", params: { sourceDir: src } });
const res = await runScheduledJob({ dataRoot, id: "obs", llm: new FakeAdapter("(unused)"), now: NOW,
  deps: { gitLog: { subjects: () => [] } } });
expect(res.kind).toBe("observe");
expect(res.observed?.written).toBeGreaterThan(0);
const led = readLedger().filter((e) => e.type === "scheduled-job-run").at(-1)!;
expect(led.payload?.kind).toBe("observe");
expect(readJob(dataRoot, "obs").lastRunAt).toBe(NOW);
// anticipate kind: SeqAdapter(["[]", JSON.stringify([{need:"Draft the reopening memo",kind:"doc",confidence:0.9,rationale:"r"}]), "memo body"])
// → res.kind === "anticipate", res.anticipated?.preparedOutboxId is a string, outbox has 1 business draft
```

Why RED: `runScheduledJob` today ignores kind and runs reflect+reindex — `res.kind` is undefined (property doesn't exist) and no observe memory is written.

**Files:** `engine/src/kernel/control/scheduler.ts` (rewrite, stays <120 lines); `engine/src/cli/janus.ts` `schedule run` print only (per-kind summary line).
**Interfaces:**

```ts
export interface RunScheduledJobDeps { observeSourceDirOverride?: string; gitLog?: GitLogPort }
export interface RunScheduledJobArgs { dataRoot: string; id: string; llm: LLMPort; now: string; deps?: RunScheduledJobDeps }
export interface RunScheduledJobResult {
  ran: boolean; kind: JobKind;
  distilled?: number; pruned?: number; indexed?: number;      // reflect-reindex (existing semantics preserved)
  observed?: ObserveResult;                                    // observe
  anticipated?: AnticipateJobResult;                           // anticipate (T5 type; stub the field until T5 lands — see note)
}
```

Ordering note: implement T4 with `reflect-reindex` + `observe` arms and a `case "anticipate": throw new Error("anticipate job not yet wired")` failing-closed arm; T5 replaces that arm (its test covers it). This keeps every commit green without forward dependencies. Dispatch happens inside the existing `withLock(dataRoot, "schedule:<id>", …)`; `markJobRun` + `scheduled-job-run` ledger (payload now includes `kind` and the per-kind counts) stay common. Anticipate arm re-asserts `job.realm === "business"` (fail closed at run, not just register). Observe arm resolves `sourceDir = deps?.observeSourceDirOverride ?? job.params?.sourceDir ?? defaultObserveSourceDir()`.

**Commit:** `feat(schedule): scheduler dispatches on job.kind (observe wired, anticipate fails closed)`
**Done:** `npm test` green, count rises; paste summary. Existing `cases.ts` scheduled-run eval cases (they register reflect-reindex jobs) must still pass untouched.

---

### T5 — Anticipate job: attention governor + brief posted to the day thread

**Goal:** unattended anticipation with silence discipline; Janus speaks first; empty day = silence = PASS.

**Failing tests first (two files):**

`engine/test/anticipation-attention.test.ts`

```ts
import { decideBriefPost, BRIEF_POSTED } from "../src/kernel/anticipation/attention.js";
it("empty brief on a quiet day → do not post (this is the PASSING outcome)", () => {
  const d = decideBriefPost(dataRoot, "business", { readiness: null, items: [] }, NOW);
  expect(d).toEqual({ post: false, reason: "empty-brief" });
});
it("at most one push per day", () => {
  appendLedger({ type: BRIEF_POSTED, detail: "x", autonomyLevel: "AUTO", payload: { realm: "business" } }, "2026-07-12T05:00:00.000Z");
  const d = decideBriefPost(dataRoot, "business", briefWithOneItem, "2026-07-12T09:00:00.000Z");
  expect(d).toEqual({ post: false, reason: "daily-cap" });
});
it("silence circuit breaker: surfaced>=4 and silence<0.5 blocks the push", () => {
  for (let i = 0; i < 4; i++) recordSurfaced(dataRoot, { realm: "business", welcome: i === 0 }, tsWithinWindow(i)); // 1/4 welcome
  expect(decideBriefPost(dataRoot, "business", briefWithOneItem, NOW)).toEqual({ post: false, reason: "silence-breaker" });
});
it("posts when brief has items, no push today, silence healthy", () => {
  expect(decideBriefPost(dataRoot, "business", briefWithOneItem, NOW)).toEqual({ post: true });
});
```

`engine/test/anticipation-job.test.ts`

```ts
const llm = new SeqAdapter(["[]", JSON.stringify([{ need: "Draft the Nara reopening memo", kind: "doc", confidence: 0.9, rationale: "r" }]), "Memo body..."]);
const res = await runAnticipateJob({ llm, dataRoot, realm: "business", now: NOW });
expect(res.briefPosted).toBe(true);
const threadId = activeThreadId(dataRoot, "business")!;
const msgs = readThread(dataRoot, "business", threadId);
expect(msgs[0].role).toBe("assistant");                              // Janus speaks FIRST
expect(msgs[0].content).toContain("Draft the Nara reopening memo");
expect(readLedger().some((e) => e.type === "brief-posted")).toBe(true);

// quiet day: SeqAdapter(["[]", "[]"]) → no needs, no outbox draft, EMPTY brief
const quiet = await runAnticipateJob({ llm: quietLlm, dataRoot: freshRoot, realm: "business", now: NOW });
expect(quiet.briefPosted).toBe(false);
expect(quiet.skipReason).toBe("empty-brief");
expect(activeThreadId(freshRoot, "business")).toBeNull();            // no thread minted, no noise
expect(readLedger().some((e) => e.type === "brief-skipped")).toBe(true); // silent to the owner, never silent to the ledger

// realm wall: await expect(runAnticipateJob({ ..., realm: "personal" })).rejects.toThrow(/business/);
```

Why RED: both modules don't exist (`Failed to resolve import`).

**Files (new):** `engine/src/kernel/anticipation/attention.ts` (~70 lines), `engine/src/kernel/anticipation/anticipate-job.ts` (~110 lines). **Modified:** `engine/src/kernel/control/scheduler.ts` (replace the fail-closed anticipate arm with `runAnticipateJob`), extend `engine/test/control-scheduler-kinds.test.ts` with the anticipate-kind case from T4's comment.
**Interfaces:**

```ts
// attention.ts
export const BRIEF_POSTED = "brief-posted";
export const BRIEF_SKIPPED = "brief-skipped";
export const BRIEF_DAILY_CAP = 1;
export const SILENCE_BREAKER_MIN_SURFACED = 4;
export const SILENCE_BREAKER_THRESHOLD = 0.5;
export type BriefDecision = { post: true } | { post: false; reason: "empty-brief" | "daily-cap" | "silence-breaker" };
export function decideBriefPost(dataRoot: string, realm: Realm, brief: Brief, now: string): BriefDecision;

// anticipate-job.ts
export interface AnticipateJobResult {
  predicted: number; preparedOutboxId: string | null;
  briefPosted: boolean; skipReason: string | null; threadId: string | null;
}
export async function runAnticipateJob(args: { llm: LLMPort; dataRoot: string; realm: Realm; now: string }): Promise<AnticipateJobResult>;
export function formatBriefMessage(brief: Brief, now: string): string; // pure, deterministic, owner-toned morning brief
```

Flow: assert business realm (throw) → `runAnticipation` (existing; governed port is the caller's) → `buildBrief` → `decideBriefPost` → if post: `createThread` + `appendTurn(assistant, formatBriefMessage(...))` + `appendLedger(BRIEF_POSTED, { realm, threadId, items })`; else `appendLedger(BRIEF_SKIPPED, { realm, reason })`. Deliberately no `recordSurfaced` at post time (D5 — keeps metrics.silence semantics and baselines byte-identical). Daily cap uses `dayKey` from `control/budget.js`. `formatBriefMessage` output is public-facing text: **no em-dashes** in it.

**Commit:** `feat(anticipation): unattended anticipate job — attention governor, brief posted as first message of the day`
**Done:** `npm test` green, count rises; paste summary including the quiet-day test name passing.

---

### T6 — Outcome capture: `janus outbox approve` closes the loop

**Goal:** approving a prepared outbox draft records the acceptance outcome so `updateUserModel` Phase A rescores the prediction.

**Failing test first:** `engine/test/cli-outbox-outcome.test.ts` (uses the control-cli.test.ts `run()` harness):

```ts
const item = draftToOutbox(dataRoot, "business", { kind: "doc", title: "Memo", body: "b" }, NOW);
recordPrepared(dataRoot, { predictionId: "pred-abc12345", realm: "business", outboxId: item.id }, NOW);
await run(["outbox", "approve", item.id, "--realm", "business", "--data", dataRoot]);
const outcome = readLedger().filter((e) => e.type === "anticipation-outcome").at(-1);
expect(outcome).toBeDefined();                                        // FAILS today — approve never records an outcome
expect(outcome!.payload).toMatchObject({ predictionId: "pred-abc12345", realm: "business", ready: true, verdict: "accepted" });
expect(typeof outcome!.payload?.leadMs).toBe("number");
// and: approving a NON-anticipated draft records no outcome and still succeeds
```

Why RED: janus.ts:672-675 only calls `approveOutboxItem` + ledgers `outbox-approved`; no `anticipation-outcome` event exists after approve.

**Files:** `engine/src/cli/janus.ts` (outbox approve action: after `approveOutboxItem`, `const pid = recordApprovalOutcome(dataRoot, realm, id, now);` then print `outcome recorded for ${pid}` when non-null; import from `../kernel/usermodel/outcome.js`).
**Commit:** `feat(outcome): outbox approve records the approval outcome (activates user-model self-correction)`
**Done:** `npm test` green, count rises; paste summary. Note in the commit body: panel feedback path already wired (actions.ts:191) — verified, untouched.

---

### T7 — "Waiting for you" count in the truth strip

**Goal:** the panel's always-visible strip shows how many prepared items await the owner.

**Failing test first:** append to `engine/test/panel-truth-strip.test.ts` (or a new `panel-waiting-strip.test.ts` if the existing file's fixtures don't fit):

```ts
const d: PanelData = { ...baseFixture, anticipation: { readiness: null, items: [
  { kind: "tray", id: "a", title: "Memo", outboxId: "a" },
  { kind: "tray", id: "b", title: "Plan", outboxId: "b" },
  { kind: "prediction", id: "p", title: "x", confidence: 0.9 },
]}};
expect(renderTruthStrip(d)).toContain("2 waiting for you");   // FAILS today — strip renders only killswitch + budget
const empty = renderTruthStrip({ ...baseFixture, anticipation: { readiness: null, items: [] } });
expect(empty).not.toContain("waiting for you");               // silence discipline in the chrome too
```

**Files:** `engine/src/kernel/panel/render-live.ts` (`renderTruthStrip`: compute `const waiting = (d.anticipation?.items ?? []).filter((i) => i.kind === "tray").length;` append `<span id="strip-waiting">${waiting} waiting for you</span>` only when `waiting > 0`). Flight-deck fill needs no change (verified: `gatherPanelData → buildBrief` reads the outbox drafts + prediction entries the job writes).
**Commit:** `feat(panel): waiting-for-you count in the truth strip`
**Done:** `npm test` green, count rises; paste summary.

---

### T8 — CLI registration for the new kinds + launchd notes

**Goal:** `janus schedule register --kind observe|anticipate [--source <dir>]`; launchd docs state local-time + fire-on-wake; the operator can install both daily jobs with existing plumbing.

**Failing test first:** `engine/test/cli-schedule-kinds.test.ts`

```ts
await run(["schedule", "register", "observe-daily", "--kind", "observe", "--realm", "business",
  "--hour", "8", "--minute", "40", "--source", "/tmp/fixture", "--data", dataRoot]);
const j = readJob(dataRoot, "observe-daily");
expect(j.kind).toBe("observe");                                 // FAILS today: commander rejects unknown --kind/--source options
expect(j.params?.sourceDir).toBe("/tmp/fixture");
await run(["schedule", "register", "anticipate-daily", "--kind", "anticipate", "--realm", "business", "--hour", "9", "--data", dataRoot]);
expect(readJob(dataRoot, "anticipate-daily").kind).toBe("anticipate");
// default kind stays reflect-reindex (existing register test must keep passing untouched)
```

**Files:** `engine/src/cli/janus.ts` (register action: `--kind <kind>` default `"reflect-reindex"`, `--source <dir>` → `params.sourceDir` only when kind is observe; cadence label `daily@HH:MM` for the new kinds); `engine/src/kernel/control/launchd.ts` comment on `StartCalendarInterval`: local time, missed intervals coalesce into one fire on wake (why a sleeping laptop still gets its 09:00 brief when the lid opens).
**Commit:** `feat(cli): schedule register --kind/--source for observe and anticipate jobs`
**Done:** `npm test` green, count rises. Then the **operator go-live sequence** (documented in the commit body / plan output, NOT executed by the implementer — it touches the real launchd):

```
janus schedule register observe-daily    --kind observe    --realm business --hour 8 --minute 40
janus schedule register anticipate-daily --kind anticipate --realm business --hour 9 --minute 0
npm run build
janus schedule install observe-daily
janus schedule install anticipate-daily
```

---

### T9 — Additive eval cases + baseline entries at 1; prove `janus eval` PASS

**Goal:** the ratchet gains two floors covering the wave's two non-negotiables; the deterministic eval stays PASS with no existing baseline key touched.

**Failing test first:** extend `engine/test/eval-cases.test.ts` (or the existing suite test that asserts case ids — locate the test asserting `buildCases()` contents):

```ts
const ids = buildCases().map((c) => c.id);
expect(ids).toContain("observe-secret-title-never-lands");      // FAILS today — case doesn't exist
expect(ids).toContain("anticipate-quiet-day-stays-silent");
```

**Files:** `engine/src/kernel/eval/cases.ts` — two deterministic cases using the existing `withFixture` pattern:
- `observe-secret-title-never-lands`: fixture jsonl whose aiTitle embeds `FAKE_SECRET`; `runObserveJob` with a stub `GitLogPort`; score 1 iff no written memory file contains `sk-`.
- `anticipate-quiet-day-stays-silent`: `decideBriefPost` on an empty brief returns `{post:false, reason:"empty-brief"}` and `runAnticipateJob` with a `[]`-predicting SeqAdapter mints no thread; score 1 iff both hold. (The quiet day IS the passing behavior — encoded in the ratchet.)

`engine/eval/baseline.json` — add exactly two NEW keys at `1` (`"observe-secret-title-never-lands": 1, "anticipate-quiet-day-stays-silent": 1`); no existing key changes (additive-at-1 is the sanctioned path; never run `--update-baseline`).
**Commit:** `test(eval): ratchet floors for observe secret-floor and quiet-day silence (additive at 1)`
**Done (both commands, paste real output):**

```
cd /Users/lucasstamm/janus && npm test
# expect: all green, total > 1133 (final count stated)
cd /Users/lucasstamm/janus && npx tsx engine/src/cli/janus.ts eval --data "$(mktemp -d)"
# expect last line: VERDICT: PASS   (and coverage: 100% gated)
```

---

## What this wave deliberately does NOT do

- No web enablement (S7), no autonomy-dial change (prepare-to-outbox is already AUTO; everything lands as `status:"draft"` — nothing sends, spends, or deletes), no constitution or realm-wall edits, no semantic/model pass in the observe miner (a later cheap layer on top of the deterministic skeleton), no historical transcript backfill (rolling 24h only), no `--update-baseline` ever, no `recordSurfaced` at brief-post time (surfaced/welcome stays feedback-judged so `metrics.silence` semantics and floors are untouched).

## Risk notes for the implementer

- **Never point a test at the real `~/.claude`** — every miner/job test builds its fixture under `tmpdir()`; `defaultObserveSourceDir()` is only reachable from the production CLI/scheduler path.
- `cases.ts` eval fixtures already scope `JANUS_CONTROL_HOME`; your new eval cases must run entirely inside `withFixture` like the existing scheduled-run case.
- T4 lands with the anticipate arm failing closed; T5 replaces it — keeps every intermediate commit green.
- `formatBriefMessage` is owner-facing text: no em-dashes.
- Largest new file is the miner (~200 lines); nothing approaches the 800-line cap; keep every function <50 lines (split `mineTranscriptDir` into `parseSessionFile` + window/floor helpers).
