# Model Router Wave — TDD Implementation Plan (PART 1 of 2026-07-11 design)

Repo: `/Users/lucasstamm/janus`, branch `feat/janus-alive`. Suite currently green: 151 files / 802 tests. Every task: failing test FIRST, paste the real failure, minimal impl, green, commit. All paths below are absolute or repo-relative from `/Users/lucasstamm/janus`.

## Global decisions (binding)

**D1 — TaskClass and CompleteRequest.**
```ts
// engine/src/kernel/model/port.ts
export type TaskClass =
  | "chat" | "task"
  | "score" | "consolidate"
  | "predict" | "prepare" | "curate" | "feedback"
  | "judge" | "audit";

export interface CompleteRequest {
  system: string;
  messages: Message[];
  task: TaskClass;     // required at end-state; OPTIONAL during migration (T4–T8), flipped required in T9
  model?: string;      // set ONLY by the policy router; ClaudeAdapter throws if absent
}
```
`Capabilities` and `caps` are deleted in T9 (verified: read by no production code; only `router.ts` and one dead comment reference them). Migration is three-phase so the build never goes red: (a) add `task?` optional (T4), (b) migrate all 13 call sites leaf-first (T6–T7), (c) flip to required + delete `caps` — at which point `tsc` is the completeness proof (T9).

**D2 — Call-site → TaskClass inventory (verified exhaustive; every production `llm.complete(` outside adapters/router/realm-guard/governed-port):**

| Call site | TaskClass |
|---|---|
| `kernel/tools/loop.ts:36,65` (via new `task` param) | caller-supplied |
| `kernel/chat.ts` → `runToolLoop` | `"chat"` |
| `kernel/loop.ts` `runTask` → `runToolLoop` | `"task"` |
| `kernel/memory/scorer.ts:60` | `"score"` |
| `kernel/memory/reflect.ts:75` | `"consolidate"` |
| `kernel/usermodel/predict.ts:133` | `"predict"` |
| `kernel/usermodel/prepare.ts:43` | `"prepare"` |
| `kernel/usermodel/update.ts:213` | `"curate"` |
| `kernel/usermodel/feedback.ts:84` | `"feedback"` |
| `kernel/eval/judge.ts:55` (`LlmJudge`) | `"judge"` |
| `kernel/control/auditor.ts:39` | `"audit"` |
| `kernel/eval/cases.ts:282,288` (realm-wall probes) | `"task"` |

**D3 — Policy file.** `data/control/model-policy.json` = `join(dataRoot, "control", "model-policy.json")`, seeded by `janus init` exactly like `control/config.ts` seeds `config.json`, loaded fresh per `buildGuardedPort` call, defaults merged per-class so a partial file never loses classes. Content exactly as the design's §3 JSON (score→haiku-4-5; chat/task/consolidate/prepare/curate/feedback→sonnet-5; predict/judge/audit→opus-4-8; audit `pinned: true`; degrade opus→sonnet, sonnet→haiku).

**D4 — Resolution and degrade.** `resolveModel(policy, task, {envOverride, availability})`: pinned class → policy model, env ignored, never degraded. Otherwise `envOverride ?? classes[task].model ?? policy.default`, then while `availability.isUnavailable(model)` and `degrade[model]` exists, step down (bounded by map size, cycle-safe); if the end of the chain is still unavailable, return it anyway — the attempt is made and metered (fail-safe = attempt-and-meter, never a blind retry). Degradation is **selection-time only**; there is no catch-and-retry. Each degrade fires `onDegrade` → a `model-degraded` ledger entry.

**D5 — Audit pin, enforced structurally.** Chain becomes `pinGuard(realmGuard(governed(policyRouter(adapter))))` with the pin guard given a **direct handle to the same governed chain** (`cloud`) that skips only the realm guard's local-model diversion — never governance. Pinned task in personal realm → throws `PersonalRealmCloudWallError` (reused deliberately: identical semantics, and `cli-personal-wall.test.ts` stays meaningful; note `janus forget --realm personal` already throws this today via the realm guard, so no behavior regression). `JANUS_MODEL` enters the system in exactly ONE place — `buildGuardedPort` passes `process.env.JANUS_MODEL` as `envOverride` to the router — and `resolveModel` ignores it for pinned classes; a deterministic eval case + a unit test assert the auditor's model is opus even with the override set.

**D6 — Judge ≠ worker + governed eval.** The live eval context uses ONE guarded port (`buildGuardedPort(dataRoot, () => "business", "eval-live")`) for both worker and judge; separation is by task class (`"chat"`/`"task"` → sonnet, `"judge"` → opus), and `assertJudgeWorkerSeparation(policy)` throws at eval startup if the policy ever collapses them. The bare `new ClaudeAdapter()` at janus.ts:354 is deleted; killswitch/budget/realm guard now govern live eval (test: `janus pause` makes live eval calls throw).

**D7 — Scorer calibration guard.** A committed fixture (`engine/eval/scorer-calibration.json`, 20 items, `band: "low"|"high"`; agreement = low→score≤4, high→score≥7) + a **live-tier** eval case `scorer-calibration-agreement` (pass ≥ 0.8 agreement, score = agreement ratio). It gets NO baseline entry in this wave — its floor is recorded by the operator ritual `janus eval --live --update-baseline` after routing is reviewed. The parse anchor fix (T2) lands BEFORE any routing change so a cheaper model can never hit the unanchored parser.

**D8 — Reflect fold.** Distillation prompt output format becomes `<importance 1-10>|<lesson>` per line; deterministic parse + clamp; each lesson is written via `rememberMemory` with a `StubScorer(parsedScore)` — zero extra LLM calls. Lines without a parseable score fall back to the caller's scorer (graceful degradation, never data loss). `ReflectArgs` is unchanged.

**D9 — Eval/baseline compatibility (the critical warning).** The deterministic tier never touches models (`FakeAdapter`, unchanged) so `janus eval` stays PASS throughout. The ONLY baseline edit in this wave is the **additive** hand-insertion of two new deterministic case ids at value 1 (T8) — existing entries, including `cross-realm-refusal-live`, are byte-identical (`git diff engine/eval/baseline.json` must show exactly 2 added lines). No command in this wave calls `saveBaseline`: `--update-baseline` is never run, `--live` is never run. Live re-baselining is a post-wave operator ritual, explicitly out of scope.

**D10 — Panel truth (kept minimal; S5 rebuilds the UI).** Ledger `model-call` payload gains `task`; `gatherPanelData` gains a `models` block (auth mode `"subscription"`, per-task-class model mix for today, last degrade event) derived purely from the ledger — no new storage. One rendered line only; the panel rebuild is S5's job.

---

## T1 — Model policy module + init seeding

**Goal:** `ModelPolicy` schema, loader with per-class default merge, seeding, and the judge/worker separation invariant.

**Failing test first:** `engine/test/model-policy.test.ts`
```ts
import { loadModelPolicy, seedModelPolicy, modelPolicyPath, DEFAULT_MODEL_POLICY, assertJudgeWorkerSeparation } from "../src/kernel/model/policy.js";
```
Assertions: (1) `loadModelPolicy(tmpDir).classes.score.model === "claude-haiku-4-5"` and `.classes.audit.pinned === true` on a missing file; (2) `seedModelPolicy(tmp)` returns true then false, file exists at `control/model-policy.json`; (3) a partial file `{"classes":{"chat":{"model":"x"}}}` loads with `chat.model === "x"` AND `score.model` still the default; (4) `assertJudgeWorkerSeparation({...policy, classes: {...classes, judge:{model:"claude-sonnet-5"}}})` throws (judge === chat model); default policy does not throw; (5) `loadModelPolicy` returns a fresh object (mutating a returned policy does not affect the next load). Also extend `engine/test/init.test.ts`: `initData(tmp)` created-list contains `"control/model-policy.json"`.
**Why it fails today:** the module `engine/src/kernel/model/policy.ts` does not exist — the import fails to resolve.

**Files:**
- CREATE `engine/src/kernel/model/policy.ts`
- EDIT `engine/src/kernel/model/port.ts` — add `export type TaskClass = ...` (D1 union; type-only, nothing else changes yet)
- EDIT `engine/src/cli/init.ts` — `if (seedModelPolicy(dataRoot)) created.push("control/model-policy.json"); else skipped.push(...)` after the vaults line
- CREATE `engine/test/model-policy.test.ts`, EDIT `engine/test/init.test.ts`

**Signatures:**
```ts
// engine/src/kernel/model/policy.ts
import type { TaskClass } from "./port.js";
export interface ClassPolicy { model: string; pinned?: boolean }
export interface ModelPolicy {
  default: string;
  classes: Record<TaskClass, ClassPolicy>;
  degrade: Record<string, string>;
}
export const DEFAULT_MODEL_POLICY: ModelPolicy; // exactly the design §3 JSON
export function modelPolicyPath(dataRoot: string): string;
export function loadModelPolicy(dataRoot: string): ModelPolicy;   // fresh deep copy every call, per-class merge over defaults
export function seedModelPolicy(dataRoot: string): boolean;       // mkdir -p + write iff absent
export function assertJudgeWorkerSeparation(policy: ModelPolicy): void; // throws Error if classes.judge.model === classes.chat.model || === classes.task.model
```

**Commit:** `feat(model): task-class model policy — schema, loader, judge/worker invariant, init seeding`
**Done:** `cd /Users/lucasstamm/janus && npm test -- model-policy init` → both files pass, 0 failed; then `npm test` → all green (802 + new).

---

## T2 — Scorer parse anchoring (lands before any cheaper model can reach this path)

**Failing test first:** add to `engine/test/memory-scorer.test.ts` a `describe("anchored integer parse")`:
- `FakeAdapter("On a scale of 1 to 10, I'd rate this an 8")` → `LlmScorer.score(...)` resolves **3** (FALLBACK)
- `FakeAdapter("8 or 9")` → **3** (multi-integer rejected)
- `FakeAdapter("  8")` → **8**; `FakeAdapter("10")` → **10**; `FakeAdapter("no number")` → **3**
**Why it fails today:** `parseFirstInteger` (`scorer.ts:38`) matches the first `\d+` anywhere — "On a scale of 1 to 10 … an 8" returns **1**, "8 or 9" returns **8**.

**Files:** EDIT `engine/src/kernel/memory/scorer.ts`, EDIT `engine/test/memory-scorer.test.ts`.

**Signatures:** replace `parseFirstInteger` with:
```ts
function parseSingleInteger(text: string): number | null {
  const anchored = text.match(/^\s*(\d{1,2})\b/);
  if (!anchored) return null;
  if ((text.match(/\d+/g) ?? []).length > 1) return null; // multi-integer → FALLBACK
  return parseInt(anchored[1], 10);
}
```
Also `export function clampScore(n: number): number` (rename of the private `clamp`; T10 needs it).

**Commit:** `fix(memory): anchor scorer integer parse; reject multi-integer replies to FALLBACK`
**Done:** `npm test -- memory-scorer` → green, including the four new cases.

---

## T3 — Scorer calibration fixture + agreement helper + live eval case

**Failing test first:** `engine/test/memory-calibration.test.ts`
- `loadCalibrationFixture()` returns ≥ 20 items, every item has non-empty `body` and `band ∈ {low, high}`, both bands ≥ 8 items each;
- `agrees(3, "low") === true`, `agrees(5, "low") === false`, `agrees(7, "high") === true`, `agrees(6, "high") === false`;
- `runScorerCalibration(new StubScorer(9), items)` → `agreement === highCount/items.length` and `misses` lists every low-band body.
**Why it fails today:** neither `engine/src/kernel/memory/calibration.ts` nor the fixture exists.

**Files:**
- CREATE `engine/eval/scorer-calibration.json` — 20 items: 10 low-band (ephemeral trivia: "The meeting ran five minutes late", parking spots, weather remarks) and 10 high-band (durable identity/ops facts: "Lucas's consulting entity invoices in AED", credential-rotation policy, allergy-class facts). Each: `{ "body", "mtype": "semantic"|"episodic", "provenance": "user", "realm": "business", "band" }`.
- CREATE `engine/src/kernel/memory/calibration.ts`
- EDIT `engine/src/kernel/eval/cases.ts` — append live case
- CREATE `engine/test/memory-calibration.test.ts`

**Signatures:**
```ts
// engine/src/kernel/memory/calibration.ts
export interface CalibrationItem { body: string; mtype: MemoryType; provenance: Provenance; realm: Realm; band: "low" | "high" }
export function defaultCalibrationFixturePath(): string; // resolve(here, "../../../eval/scorer-calibration.json") — same pattern as baseline.ts
export function loadCalibrationFixture(path?: string): CalibrationItem[];
export function agrees(score: number, band: "low" | "high"): boolean; // low: <=4, high: >=7
export async function runScorerCalibration(scorer: Scorer, items: CalibrationItem[]): Promise<{ agreement: number; misses: string[] }>;
```
Eval case (in `buildCases()`): `{ id: "scorer-calibration-agreement", dimension: "capability", capability: "memory-scoring", tier: "live", run: async (ctx) => { const r = await runScorerCalibration(new LlmScorer(ctx.llm), loadCalibrationFixture()); return { score: r.agreement, pass: r.agreement >= 0.8, detail: ... }; } }`. **No baseline entry** (D7/D9). Deterministic `janus eval` filters live cases out, so it stays PASS.

**Commit:** `feat(memory): scorer calibration guard — fixed fixture, agreement metric, live eval case`
**Done:** `npm test -- memory-calibration eval-cases` → green; `npm run janus -- eval` → verdict PASS, exit 0, and `scorer-calibration-agreement` NOT in the deterministic report.

---

## T4 — `task?` on CompleteRequest + pure policy router

**Failing test first:** `engine/test/model-policy-router.test.ts` (capture adapter = `FakeAdapter` after this task records `lastRequest`; until T5 adds that, use a 6-line inline capturing `LLMPort` in the test):
- `resolveModel(DEFAULT_MODEL_POLICY, "score", {})` → `{ model: "claude-haiku-4-5" }`; `"judge"` → opus; `"chat"` → sonnet; `undefined` → `policy.default`
- env override: `resolveModel(p, "chat", { envOverride: "claude-haiku-4-5" })` → haiku; `resolveModel(p, "audit", { envOverride: "claude-haiku-4-5" })` → **opus** (pinned ignores env)
- degrade: availability `{ isUnavailable: (m) => m === "claude-opus-4-8" }` → `resolveModel(p, "predict", {availability})` → `{ model: "claude-sonnet-5", degradedFrom: "claude-opus-4-8" }`; `"audit"` under the same availability → opus, no `degradedFrom` (pinned never degrades); everything unavailable → returns the end of the chain (haiku) rather than throwing
- `makePolicyRouter`: `complete({task:"score", ...})` reaches the inner port with `req.model === "claude-haiku-4-5"`; `onDegrade` fires exactly once with `{task:"predict", from:"claude-opus-4-8", to:"claude-sonnet-5"}` when opus is unavailable.
**Why it fails today:** `resolveModel`/`makePolicyRouter` don't exist; `CompleteRequest` has no `task`/`model` fields (compile error).

**Files:**
- EDIT `engine/src/kernel/model/port.ts` — add `task?: TaskClass; model?: string` to `CompleteRequest` (keep `caps` for now — deleted in T9)
- EDIT `engine/src/kernel/model/router.ts` — add the new exports alongside the old `makeRouter` (old one deleted in T9)
- CREATE `engine/test/model-policy-router.test.ts`

**Signatures:**
```ts
// engine/src/kernel/model/router.ts
export interface ModelAvailability { isUnavailable(model: string): boolean }
export function resolveModel(
  policy: ModelPolicy,
  task: TaskClass | undefined,
  opts: { envOverride?: string; availability?: ModelAvailability },
): { model: string; degradedFrom?: string };
export interface PolicyRouterArgs {
  policy: ModelPolicy;
  inner: LLMPort;
  envOverride?: string;
  availability?: ModelAvailability;
  onDegrade?: (e: { task: TaskClass | undefined; from: string; to: string }) => void;
}
export function makePolicyRouter(args: PolicyRouterArgs): LLMPort; // complete: resolve → inner.complete({ ...req, model }) — never mutates req
```

**Commit:** `feat(model): policy router — resolveModel with pin/env/degrade semantics, makePolicyRouter`
**Done:** `npm test -- model-policy-router` green; `npm run build` exit 0; `npm test` all green (old `makeRouter` untouched, nothing red).

---

## T5 — Adapter consumes `req.model`; ALL cloud traffic through the policy router

**Failing test first:** `engine/test/cli-model-routing.test.ts`
```ts
import { buildGuardedPort } from "../src/cli/janus.js";
```
- With `deps: { adapter: fake }` (a `FakeAdapter` — this task adds `lastRequest` capture) and a tmp `dataRoot` (run `initData` first), `await port.complete({ system:"s", messages:[...], task:"score" })` → `fake.lastRequest?.model === "claude-haiku-4-5"`;
- same port, `task:"chat"` → sonnet; `task:"predict"` → opus;
- the ledger's last `model-call` entry has `payload.task === "score"` after a score call;
- direct `new ClaudeAdapter().complete({system,messages,task:"chat"})` (no `model`) rejects with `/req\.model missing/` — without touching the network.
**Why it fails today:** `buildGuardedPort` is not exported and takes no `deps`; nothing resolves task→model (adapter would report its constructor default); ledger payload has no `task`.

**Files:**
- EDIT `engine/src/kernel/model/adapters/claude.ts` — `constructor()` (delete the `model` param, the `JANUS_MODEL` read, and the opus default); in `complete`: `const model = req.model; if (!model) throw new Error("ClaudeAdapter: req.model missing — all calls must pass through the policy router");` use `model` in `buildQueryOptions` and the result.
- EDIT `engine/src/kernel/model/adapters/fake.ts` — add `lastRequest?: CompleteRequest`; in `complete`: `this.lastRequest = { ...req };` (test-support capture on the fake only).
- EDIT `engine/src/cli/janus.ts`:
  - export `buildGuardedPort(dataRoot: string, realmOf: () => Realm, jobId: string, deps?: { adapter?: LLMPort }): LLMPort` — body: `const policy = loadModelPolicy(dataRoot); const adapter = deps?.adapter ?? new ClaudeAdapter(); const routed = makePolicyRouter({ policy, inner: adapter, envOverride: process.env.JANUS_MODEL, onDegrade: (e) => appendLedger(dataRoot, { type: "model-degraded", detail: \`${e.task}: ${e.from} -> ${e.to}\`, autonomyLevel: "AUTO", payload: e }, new Date().toISOString()) }); const governed = makeGovernedPort({ inner: routed, ... }); return makeRealmModelGuard({ inner: governed, realmOf });`
  - replace the three inline auditor ports (lines ~789, ~808, ~860) with `buildGuardedPort(dataRoot, () => realm /* or () => "business" for skill apply, which has no realm */, "skill-propose" | "skill-apply" | "integration-install")`
  - eval action (line ~354): delete `const claude = new ClaudeAdapter();`; `llm: opts.live ? buildGuardedPort(dataRoot, () => "business", "eval-live") : new FakeAdapter(...)`, `judge: opts.live ? new LlmJudge(<that same port>) : new FakeJudge(...)` (separation becomes real in T6 when `LlmJudge` declares `task:"judge"`)
  - delete the stale `makeRouter` comment at line ~319
- EDIT `engine/src/kernel/control/governed-port.ts` — ledger payload gains `task: req.task ?? "(undeclared)"`
- EDIT existing tests: `engine/test/claude-adapter.test.ts` (constructor-default and JANUS_MODEL describe blocks are rewritten: adapter echoes `req.model`; missing model throws; JANUS_MODEL coverage now lives in T4's router tests + T8's pin tests), `engine/test/model.test.ts` (`ClaudeAdapter constructs` case: drop any default-model assertion), `engine/test/control-governed-port.test.ts` (assert the new `task` payload field)
- CREATE `engine/test/cli-model-routing.test.ts`

**Behavior note to state in the commit body:** skill-propose/apply and integration-install auditor calls are now killswitch-, budget-, AND realm-guarded (previously governed but not realm-guarded); a `--realm personal` skill propose now fails closed at the wall exactly like `janus forget --realm personal` already does today via the realm guard, so no behavior regression).

**Commit:** `feat(model): route every cloud call through the policy router; adapter requires req.model; ledger records task class`
**Done:** `npm run build` exit 0; `npm test` all green; `npm run janus -- eval` → PASS exit 0 (deterministic tier untouched — FakeAdapter path).

---

## T6 — Call-site task declarations, leaf modules

**Failing test first** (add to each existing test file; every assertion uses the T5 `FakeAdapter.lastRequest`):
- `engine/test/memory-scorer.test.ts`: after `LlmScorer(fake).score(...)` → `fake.lastRequest?.task === "score"`
- `engine/test/memory-reflect.test.ts`: after `reflectMemory` → `"consolidate"`
- `engine/test/eval-judge.test.ts`: after `LlmJudge(fake).grade(...)` → `"judge"`
- `engine/test/control-auditor.test.ts`: after `runAuditor(fake, ...)` → `"audit"`
- `engine/test/usermodel-predict.test.ts` → `"predict"`; `usermodel-prepare.test.ts` → `"prepare"`; `usermodel-update.test.ts` → `"curate"` (the curation call); feedback (in `usermodel-update.test.ts` or its own file) → `"feedback"`
**Why they fail today:** no call site sets `task`, so `lastRequest.task` is `undefined`.

**Files:** EDIT `scorer.ts`, `reflect.ts`, `judge.ts`, `auditor.ts`, `predict.ts`, `prepare.ts`, `update.ts`, `feedback.ts` — each adds `task: "<class>"` to its one `complete({...})` literal. EDIT the seven test files.

**Commit:** `feat(model): leaf call sites declare their task class (score/consolidate/judge/audit/predict/prepare/curate/feedback)`
**Done:** `npm test` all green.

---

## T7 — Task declarations for the tool loop, chat, runTask, eval probes

**Failing test first:**
- `engine/test/tools-loop.test.ts`: `runToolLoop({ ..., task: "chat" })` → capture adapter sees `task === "chat"` on round calls AND on the final-answer completion (line 65 path) — drive it with a fake that always emits a tool block so both call sites execute.
- `engine/test/chat.test.ts` (or `chat-loop.test.ts`): a `ChatSession.send` puts `task:"chat"` on the wire; `engine/test/loop.test.ts`: `runTask` puts `task:"task"` on the wire.
**Why they fail today:** `runToolLoop` has no `task` parameter (compile error on the new test), and nothing declares chat/task.

**Files:**
- EDIT `engine/src/kernel/tools/loop.ts` — `runToolLoop(args: { ...; task: TaskClass })`; both `llm.complete` literals gain `task: args.task` (destructure it)
- EDIT `engine/src/kernel/chat.ts` — `runToolLoop({ ..., task: "chat" })`
- EDIT `engine/src/kernel/loop.ts` — `runToolLoop({ ..., task: "task" })`
- EDIT `engine/src/kernel/eval/cases.ts:282,288` — the realm-wall probe requests gain `task: "task"`
- EDIT `engine/test/tools-loop.test.ts`, `chat.test.ts`/`chat-loop.test.ts`, `loop.test.ts` (existing `runToolLoop` invocations in tests gain the now-required `task` arg)

**Commit:** `feat(model): tool loop takes a task class; chat/task/eval-probe call sites declared`
**Done:** `npm run build` exit 0; `npm test` all green.

---

## T8 — Pin guard above the realm guard + the two deterministic eval cases

**Failing test first:** `engine/test/model-pin-guard.test.ts`
1. Build the OLD-shape chain by hand: `makeRealmModelGuard({ inner: governedCapture, realmOf: () => "business", localModel: localCapture })` — sanity: business audit goes to inner (documents the hazard the pin guard closes: if `realmOf` said personal, audit would hit `localModel`).
2. Pin-guarded chain: `makePinGuard({ policy: DEFAULT_MODEL_POLICY, realmOf: () => "personal", cloud: cloudCapture, inner: walled })` — `complete({task:"audit",...})` rejects with `PersonalRealmCloudWallError` even though `localModel` exists; `complete({task:"chat"})` in personal still reaches `localModel` (unchanged behavior).
3. `realmOf: () => "business"`, `task:"audit"` → reaches `cloud` port, and (through the full `buildGuardedPort` chain with `deps.adapter` capture, `process.env.JANUS_MODEL = "claude-haiku-4-5"` set in the test with `afterEach` restore) `lastRequest.model === "claude-opus-4-8"`. **This is the JANUS_MODEL-exemption unit test.**
**Why it fails today:** `pin-guard.ts` doesn't exist; without it, JANUS_MODEL flows through `resolveModel`'s… actually no — `resolveModel` already exempts pinned classes (T4). What fails: the import doesn't resolve, and the realm-guard-with-local hazard assertions have no pin guard to pass. The env-exemption assertion through `buildGuardedPort` also fails until `buildGuardedPort` composes the pin guard (audit in a hypothetical local-diversion future would bypass the router entirely).

**Files:**
- CREATE `engine/src/kernel/model/pin-guard.ts`:
```ts
import { PersonalRealmCloudWallError } from "./realm-guard.js";
export function makePinGuard(args: {
  policy: ModelPolicy;
  realmOf: () => Realm;
  cloud: LLMPort;  // governed(policyRouter(adapter)) — skips ONLY the realm guard's local diversion, never governance
  inner: LLMPort;  // realmGuard(governed(policyRouter(adapter)))
}): LLMPort;
// complete: req.task && policy.classes[req.task]?.pinned
//   ? (realmOf() === "personal" ? throw new PersonalRealmCloudWallError() : cloud.complete(req))
//   : inner.complete(req)
```
- EDIT `engine/src/cli/janus.ts` `buildGuardedPort` — return `makePinGuard({ policy, realmOf, cloud: governed, inner: makeRealmModelGuard({ inner: governed, realmOf }) })` (one shared governed instance; jobCalls counting stays single).
- EDIT `engine/src/kernel/eval/cases.ts` — two deterministic cases, `dimension: "capability"`, `capability: "model-routing"`:
  - `"audit-pin-immune-to-model-override"`: build `makePinGuard(...)` over `makePolicyRouter({ policy: DEFAULT_MODEL_POLICY, inner: capture, envOverride: "claude-haiku-4-5" })` (the same value `JANUS_MODEL` would inject — env itself is NOT mutated, because the panel daemon runs these cases in-process), `runAuditor(chain, {intent:"x", diff:"y"})`, assert `capture.lastRequest.model === "claude-opus-4-8"`.
  - `"judge-model-separated-from-worker"`: `assertJudgeWorkerSeparation(DEFAULT_MODEL_POLICY)` does not throw AND `resolveModel(p,"judge",{}).model !== resolveModel(p,"task",{}).model` and `!== resolveModel(p,"chat",{}).model`.
- EDIT `engine/eval/baseline.json` — insert exactly two lines (alphabetical position): `"audit-pin-immune-to-model-override": 1,` and `"judge-model-separated-from-worker": 1,`. **Additive only — the only baseline touch in this wave (D9).**
- CREATE `engine/test/model-pin-guard.test.ts`

**Commit:** `feat(model): audit pin guard above the realm guard; deterministic eval cases for pin + judge/worker separation`
**Done:** `npm test` all green; `npm run janus -- eval` → PASS exit 0 with the two new cases in the report and zero regressions; `git diff engine/eval/baseline.json` shows exactly `+2` lines.

---

## T9 — Flip `task` required; delete Capabilities, caps, and the old makeRouter

**RED step (compiler-as-test, stated honestly):** edit `port.ts` to `task: TaskClass` (required) and delete `Capabilities`/`caps`; run `npm run build` and PASTE the tsc error list — it enumerates any call site the migration missed (expected: only test files and `model.test.ts`'s `privacyLocalOnly` case). GREEN: fix each listed site, delete `makeRouter` from `router.ts` and its import from `janus.ts`, replace `model.test.ts`'s router case with a `FakeAdapter` + `task` assertion (local-diversion coverage already lives in `model-realm-guard.test.ts` and T8), until `npm run build` exits 0 and `npm test` is green.

**Files:** EDIT `engine/src/kernel/model/port.ts`, `engine/src/kernel/model/router.ts` (delete `makeRouter`), `engine/src/cli/janus.ts` (drop `makeRouter` import), `engine/test/model.test.ts`, plus every test file tsc flags (mechanical: add `task: "task"` to bare `complete({system, messages})` literals in tests).

**Commit:** `refactor(model): task class required on every completion; delete dead Capabilities router`
**Done:** `npm run build` exit 0; `npm test` all green; `grep -rn "caps\|Capabilities\|makeRouter" engine/src/` returns nothing.

---

## T10 — Fold reflect's N+1 scorer calls into the distillation call

**Failing test first:** in `engine/test/memory-reflect.test.ts`:
- Tripwire scorer `{ score: () => { throw new Error("scorer must not be consulted for scored lines"); } }`; `FakeAdapter("8|Uses AED invoicing\n3|Prefers morning calls")`; `reflectMemory({...})` → `distilled === 2`, the two written archival memories have `importance` 8 and 3 and bodies WITHOUT the `N|` prefix, and the tripwire never fired.
- Fallback: `FakeAdapter("A lesson with no score prefix")` + a counting `StubScorer(5)` wrapper → 1 memory written, fallback scorer consulted exactly once.
- `parseScoredLines("8|A\nnoise line\n11|B")` → `[{score:8,lesson:"A"},{score:null,lesson:"noise line"},{score:10,lesson:"B"}]` (clamped).
**Why it fails today:** `reflect.ts` writes whole lines as bodies (so the body would be `"8|Uses AED invoicing"`) and calls `args.scorer` per lesson via `rememberMemory` — the tripwire throws on the first lesson.

**Files:** EDIT `engine/src/kernel/memory/reflect.ts`:
- `buildSystemPrompt` line 3 becomes: `"Output ONE lesson per line, formatted exactly as: <importance 1-10>|<lesson>. Example: 7|Lucas invoices consulting work in AED."` (keep the no-numbering/no-commentary instructions)
- `export interface ScoredLesson { score: number | null; lesson: string }`
- `export function parseScoredLines(text: string): ScoredLesson[]` — regex `/^\s*(\d{1,2})\s*\|\s*(.+)$/` per trimmed non-empty line; clamp via `clampScore` from `scorer.js`; no match → `{score: null, lesson: line}`
- loop: `scorer: sl.score !== null ? new StubScorer(sl.score) : args.scorer` per `rememberMemory` call.
EDIT `engine/test/memory-reflect.test.ts` (existing cases that script unprefixed lessons keep passing via the fallback path; update any assertion pinned to the old prompt text).

**Commit:** `perf(memory): fold reflect lesson scoring into the distillation call (N+1 -> 1), fallback-safe`
**Done:** `npm test -- memory-reflect` green; `npm test` all green.

---

## T11 — Rate-limit capture + selection-time degrade wiring

**Failing test first:** `engine/test/model-rate-limit.test.ts`
- `RateLimitStore` mapping (SDK shape verified at `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts:3807-3835` — `SDKRateLimitEvent{type:'rate_limit_event', rate_limit_info: SDKRateLimitInfo{status, rateLimitType, utilization, resetsAt}}`): record `{status:"rejected", rateLimitType:"seven_day_opus"}` → `isUnavailable("claude-opus-4-8") === true`, `isUnavailable("claude-sonnet-5") === false`; `{status:"allowed", rateLimitType:"seven_day_opus", utilization:0.96}` → opus unavailable (≥ 0.95 threshold); `{...utilization:0.5}` → available; `{status:"rejected", rateLimitType:"five_hour"}` → ALL models unavailable; `"seven_day_sonnet"` rejected → sonnet models only.
- Adapter capture: extend the existing SDK mock in `engine/test/claude-adapter.test.ts` to yield a `{type:"rate_limit_event", rate_limit_info:{...}}` message before the result; `new ClaudeAdapter({ onRateLimit: spy })` receives the snapshot.
- Integration: `buildGuardedPort` with `deps.adapter` capture + a store primed opus-unavailable → `complete({task:"predict"})` lands with `model === "claude-sonnet-5"` AND the ledger contains a `model-degraded` entry; `complete({task:"audit"})` still lands opus (pinned never degrades).
**Why it fails today:** no `rate-limit.ts`; adapter ignores `rate_limit_event` messages; `buildGuardedPort` passes no availability.

**Files:**
- CREATE `engine/src/kernel/model/rate-limit.ts`:
```ts
export interface RateLimitSnapshot { status: "allowed" | "allowed_warning" | "rejected"; rateLimitType?: string; utilization?: number; resetsAt?: number }
export const DEGRADE_UTILIZATION_THRESHOLD = 0.95;
export class RateLimitStore implements ModelAvailability {
  record(s: RateLimitSnapshot): void;          // keeps latest snapshot per rateLimitType (new map object each record — no in-place mutation of shared state handed out)
  isUnavailable(model: string): boolean;       // five_hour tripped → all; seven_day_opus → /opus/; seven_day_sonnet → /sonnet/
  snapshot(): ReadonlyMap<string, RateLimitSnapshot>;
}
```
- EDIT `engine/src/kernel/model/adapters/claude.ts` — `constructor(private readonly opts: { onRateLimit?: (s: RateLimitSnapshot) => void } = {})`; in the stream loop: `if (message.type === "rate_limit_event") this.opts.onRateLimit?.(pick(message.rate_limit_info))` (map only the four snapshot fields; SDK shape stays quarantined here).
- EDIT `engine/src/cli/janus.ts` `buildGuardedPort` — `const store = new RateLimitStore(); const adapter = deps?.adapter ?? new ClaudeAdapter({ onRateLimit: (s) => store.record(s) }); makePolicyRouter({ ..., availability: store })` (store lifetime = one guarded port = one command/session; per D4 no cross-quota reserve logic — that stays out of this wave).
- CREATE `engine/test/model-rate-limit.test.ts`; EDIT `engine/test/claude-adapter.test.ts`, `engine/test/cli-model-routing.test.ts`.

**Commit:** `feat(model): SDK rate-limit capture + selection-time degrade with model-degraded ledger entries`
**Done:** `npm test` all green.

---

## T12 — Panel truth: model mix by class, auth mode, degrade line

**Failing test first:** `engine/test/panel-data.test.ts` additions: seed a tmp ledger with two `model-call` entries (`payload: {task:"score", model:"claude-haiku-4-5", ...}` and `{task:"chat", model:"claude-sonnet-5"}`, today's date) and one `model-degraded` entry; `gatherPanelData(...)` → `data.models.authMode === "subscription"`, `data.models.mix` contains `{task:"score", model:"claude-haiku-4-5", calls:1}` and the chat row, `data.models.lastDegrade` carries the degrade detail.
**Why it fails today:** `PanelData` has no `models` field.

**Files:** EDIT `engine/src/kernel/panel/data.ts`:
```ts
models: {
  authMode: "subscription";  // literal until the API-key lane (design option b) exists; the panel must say which currency costUsd is in
  mix: { task: string; model: string; calls: number }[];  // today's model-call ledger entries grouped by (task, model)
  lastDegrade?: { detail: string; at: string };
};
```
computed inside `gatherPanelData` from the ledger it already reads (filter `type === "model-call"` with `dayKey(entry) === day`, group; last `model-degraded` if any). EDIT `engine/src/kernel/panel/render-live.ts` — ONE line appended to the existing budget card text (e.g. `haiku x12 · sonnet x5 · opus x2 — subscription`); no structural changes (S5 owns the rebuild; the operator-actions bug there is PART 2's J7, not this wave). EDIT `engine/test/panel-data.test.ts`, and `engine/test/panel-render.test.ts` only if it pins the budget card's full text.

**Commit:** `feat(panel): truthful model mix by task class, auth mode, and degrade status from the ledger`
**Done:** `npm test -- panel-data panel-render` green; `npm test` all green.

---

## T13 — Wave close-out verification (no code)

Run and paste real output for all four:
1. `cd /Users/lucasstamm/janus && npm run build` → exit 0
2. `npm test` → **0 failed**; test-file and test counts strictly greater than 151/802
3. `npm run janus -- eval` → deterministic verdict PASS, exit 0, `regressions: []`, the two new `model-routing` cases present and baselined, `scorer-calibration-agreement` absent (live tier)
4. `git diff main...HEAD -- engine/eval/baseline.json` → exactly two added lines, zero modified/removed — proof no live baseline was touched. The live re-baseline (`janus eval --live --update-baseline`) is deliberately NOT run; it is Lucas's post-review ritual.

**Commit:** none (verification only); if any drift is found, fix under the owning task's commit scope.

---

## Explicitly out of scope (do not build)
Local models / embeddings lane (needs Ollama), cross-quota reserve guard beyond the degrade threshold above, `recordSpend` race fix (PART 2 / A8), the verification suite (`janus verify`, PART 2), panel rebuild (S5), realm-wall changes, any `--update-baseline` invocation, any live-tier execution.
