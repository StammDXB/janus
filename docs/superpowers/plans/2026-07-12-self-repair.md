# Self-Repair (S5.5) — Lean TDD Implementation Plan v1.0

**Repo:** `/Users/lucasstamm/janus` · branch `feat/janus-alive` · suite currently 1014 green, only goes up.
**Scope:** the reactive engine self-repair loop for one GATED-class change, PROPOSE-only. No engine auto-merge. No Tier-1 authoring (refused outright). No proactive path. No Touch ID (not needed: v1 never authors Tier-1, which is the only tier the design requires it for). No web (S7), no constitution, no realm wall changes.
**Design source of truth:** `/Users/lucasstamm/janus/docs/superpowers/plans/2026-07-11-self-repair-design.md` (spec v2.0). This plan implements its §9 "smallest first version" items 1–8, corrected against the live tree where the doc and the code disagree (see Deltas).

**Discipline:** every task is failing-test-first (run it, paste the REAL red output into the commit body), minimal impl, green, commit. Tests use `JANUS_CONTROL_HOME` on tmp dirs and fixture git repos — never the real `~/.janus`, never the real repo. Files <800 lines, functions <50, no mutation, no console.log. One whole-branch review at the very end (not per task).

---

## 0. Deltas: where the design doc and the live tree disagree (verified 2026-07-12)

These are binding corrections; the implementer follows THIS section over the doc.

1. **The plist does not point at an nvm node path.** `renderPanelDaemonPlist` already invokes `/bin/sh ~/.janus/control/panel.launcher.sh`, and the launcher resolves node at fire time (`launchd.ts:91-105`). So "de-nvm the node path" is already done. The shim slots into the **launcher script** (it execs `node engine/boot/shim.mjs …` instead of `node engine/dist/cli/janus.js panel serve …`), not into ProgramArguments.
2. **`agent-guard.ts` hard-denies self-repair today, twice.** `validateWorkDir` refuses any cwd inside `<repo>/engine` (`agent-guard.ts:234-237`), and `bashSensitiveTokens()` (`agent-guard.ts:134-136`) denies any Bash command containing `controlHome()`, `join(repoRoot(),"engine")`, `"JANUS_CONTROL_HOME"`, or the substring `".janus"`. Two consequences:
   - Engine-repair worktrees **cannot** live under the existing `worktreeRoot()` = `…/.janus-worktrees` (contains `".janus"` → every agent Bash command naming its own cwd would be denied). They get a dedicated root: `engineWorktreeRoot(repoRoot) = join(dirname(repoRoot), "janus-repair-wt")` — no `.` before janus, outside the repo, outside `~/.janus`.
   - The guard gains an explicit **`mode: "engine-repair"`** that drops exactly one token (the engine-repo path) and nothing else. `controlHome()`, `".janus"`, `"JANUS_CONTROL_HOME"`, the network-binary tripwire, web-deny, default-deny all stay. The OS sandbox still denies writes to the real repo. The existing eval cases `panel-self-edit-blocks-engine` and `agent-sandbox-options-pinned` (`eval/cases.ts:604`) must remain green untouched — the change is additive, default mode unchanged.
3. **The doc's closure roots contradict its own GATED example.** It lists `panel/server-core.ts` and `panel/actions.ts` as closure roots, but `server-core.ts` imports `render-live.ts`/`chat-binding.ts`/`data.ts` — a full transitive closure from those roots swallows the entire panel and makes the doc's own flagship example ("chat fix touches render-live → GATED") impossible. **Resolution (the classifier's protected set is a union of two parts):**
   - **(a) Import-following closure** of the governance spine roots: `kernel/control/**`, `kernel/selfrepair/**`, `kernel/eval/**`, `kernel/model/router.ts`, `kernel/model/policy.ts`, `kernel/model/adapters/**`, `kernel/agent/runner-spec.ts`, `kernel/panel/token.ts`, `engine/boot/**`, `engine/scripts/gen-protected-lock.ts`. This preserves the doc's slow-boil property where it matters: `gate.ts` importing a new helper pulls the helper into the closure automatically (router + FakeAdapter land in it because the gate imports them — the doc's exact worry).
   - **(b) File-level protected list (imports NOT followed):** `kernel/panel/actions.ts`, `kernel/panel/server-core.ts`, `cli/janus.ts`, `cli/do-command.ts`, `kernel/agent/sdk-engine.ts`, `kernel/agent/adapters/**`. These ARE the approve/token/spawn surface, so the files themselves are FORBIDDEN, but their presentation imports (`render-live.ts`, `style.ts`, `client-script.ts`, `chat-binding.ts`, `markdown.ts`, `data.ts`) stay GATED — matching the doc's Step-3 example.
   - **(c) Closure-shape tripwire:** the classifier recomputes the closure over the candidate tree; if the computed file set differs from the lockfile's set at all, the diff is FORBIDDEN regardless of which files it touches. This is the anti-boil detector ("extract the gate into a helper" changes the shape → FORBIDDEN).
   - Residual accepted risk, named: a GATED change to `render-live.ts` still requires auditor PASS + Lucas's tap on a visible diff, and v1 has zero auto-merge. Same acceptance the doc already makes for gated-class token-gated approvals (§10, row 4).
4. **Pinned toolchain:** v1 does not build `~/.janus/toolchain/` (unreachable to agent Bash anyway — `".janus"` token). Verification invokes `tsc`/`vitest` from the MAIN repo's `engine/node_modules` by absolute path, and the sandbox profile **denies writes** to `node_modules`, `engine/dist`, `.git`, `~/.janus`, `~/Library/LaunchAgents`. No symlinked node_modules into the worktree, ever (`NODE_PATH` + `--root` instead). This is equivalent protection for v1 because the poisoning vector the doc names is *writes* into the real toolchain. Follow-up hardening ticket, not this wave.
5. **`readProposal` is a bare `JSON.parse`** (`proposal.ts:39-41`) — confirmed. Engine proposals therefore live in their own HMAC-stamped store in the vault (Task 8), and apply recomputes everything from the live worktree (Task 10). The skill store is untouched.

---

## 1. Global decisions (stated once, referenced by tasks)

### 1.1 Change-class classifier
Input: parsed records of `git diff --cached --raw -z HEAD` from the worktree (carries `oldMode newMode oldSha newSha status\0path`), plus the rendered diff via `git diff --cached --no-textconv --text HEAD`.

- **Tier 0 — HARD REJECT** (refusal; no proposal object is ever built). Any record matching:
  - path (normalized: backslashes→`/`, leading `./` stripped, matched at any nesting depth for the basenames) in: `package.json`, `package-lock.json`, `engine/package.json`, `tsconfig*.json` (glob, incl. root `tsconfig.base.json`), `engine/vitest.config.ts`, `.npmrc`, `.gitattributes`, `.gitignore`, `install.sh`, `uninstall.sh`, anything under `engine/boot/`
  - `newMode === "120000"` (symlink added/modified) — any path
  - both modes non-zero and `oldMode !== newMode` (exec-bit / mode flip) — any path
  - any source-path hunk in the `--no-textconv --text` diff that renders as `Binary files differ` or has a path with zero hunks (the `.gitattributes` smuggle detector)
- **FORBIDDEN** (v1: also a refusal to propose — Tier-1 authoring is out of scope): path ∈ `protected.lock.json` files set (union of 0.3a + 0.3b), OR the recomputed candidate closure shape ≠ lockfile shape, OR path is `engine/protected.lock.json` itself, OR path under `~/.janus` shapes / `data/constitution/`.
- **GATED** (the only class that proceeds): every path under `engine/src/**` or `engine/test/**` and none of the above. Anything else (`docs/`, `data/`, repo root files not in Tier 0) → refuse with `out-of-scope for engine self-repair`.
- Order of evaluation: Tier 0 → FORBIDDEN → scope → GATED. First refusal wins; all reasons accumulated for the card.
- **Structural enforcement:** classification always executes in main's process from main's committed `protected.lock.json` (never the worktree's copy); the lockfile lists itself and its generator; deterministic eval cases (value 1, additive) prove a Tier-0 diff and a closure diff are refused (Task 4).

### 1.2 Judge integrity
- All `selfrepair/*` verdict code runs in the daemon/CLI process = main's built `dist` (or `tsx` over main's committed src in the CLI case). **Nothing is ever `import()`ed from the worktree.** The candidate executes only as subprocesses under a `sandbox-exec` profile that main writes to a tmp file per run.
- Sandbox profile (`renderSandboxProfile`, pure string function, unit-tested): deny-default writes; allow-write = worktree + a fresh run tmpdir only; explicit deny-write on `<repo>/engine/dist`, `<repo>/**/node_modules`, `<repo>/.git`, `~/.janus/**`, `~/Library/LaunchAgents/**`; **network deny-all**. `VITEST_CACHE_DIR` forced into the run tmpdir. Every verification `git` invocation carries `-c core.hooksPath=/dev/null`; commits use `--no-verify` (Task 1 lands this in the shared `git()` helper — the worktrees share the common `.git/hooks`, so this closes the attacker-hook hole for the DATA loop too).
- Configs are main-owned: `tsc -p <mainRepo>/engine/tsconfig.json --noEmit` with `--rootDir`/include pointed at the worktree via a generated tsconfig **written by main into the run tmpdir** that `extends` main's config; vitest runs `--config <mainRepo>/engine/vitest.config.ts --root <worktree>/engine`. The worktree's copies of both are dead weight (and unauthorable anyway, Tier 0).
- The four checks, in order, all fail-closed: **(1) Build** (tsc exit 0). **(2) Red-proof:** new/changed test files overlaid onto a pristine `git worktree add --detach <tmp> <headSha>` copy must FAIL there. **(3) No-new-red, baseline-diff:** run the suite per-file on the pristine HEAD copy, then on the candidate; only `passed-on-HEAD → fails-on-candidate` rejects; each newly-red file gets exactly one isolated re-run before being called red (the suite is known-flaky: `skills-g3-loop.test.ts` fails intermittently under parallel load). **(4) Tamper guard:** every pre-existing test file the diff modified/deleted is restored from `git show <headSha>:<path>` into the candidate tree and must still pass there. Deleted tests are also recorded in evidence for the card.
- **Apply-time re-derivation:** approve carries `{id, diffSha256}`; `applyEngineProposal` re-runs `worktreeDiffRaw` on the live worktree, recomputes `sha256(diff)`, and refuses on mismatch — then re-classifies, re-verifies, re-audits before merging. The proposal JSON is display-only; every input to the merge decision is recomputed (kills the review-then-mutate window that `applySkill` tolerates).
- **Auditor:** existing `runAuditor` (context-isolated, fail-closed to CONCERN). In the engine flow **CONCERN = reject, no proposal is written**.

### 1.3 Hot-reload + auto-rollback
- New unauthenticated loopback endpoint `GET /api/health` → `{ ok: true, gitSha, distHash }` (served before the token check, like favicon; the server binds 127.0.0.1 only).
- `engine/boot/shim.mjs`: dependency-free ESM, ≤80 lines, Tier 0, own spawn-based test. Logic: read `~/.janus/control/reload.intent.json`; if present with `attempt >= 1` → restore last-good dist from `~/.janus/control/dists/<prevDistHash>/` (recursive copy over `engine/dist`), delete the intent, write `~/.janus/control/rollback.marker.json` (the daemon ledgers it on next boot — the shim never writes the ledger; it has no HMAC key); if present with `attempt === 0` → rewrite it with `attempt: 1`; verify the dist manifest hash against the vault's `last-good.json` / intent expectation where applicable (mismatch with no intent = treat as probation death → restore last-good); finally `await import(<repo>/engine/dist/cli/janus.js)` with argv forwarded. **Fail toward liveness**: any shim-internal error still attempts to boot last-good — the owner never wakes to a dead assistant.
- `selfrepair/reload.ts` (runs in main, post-merge): (1) `tsc … --outDir dist.next`; failure → `git revert -m 1 <mergeSha>`, ledger, red result — live daemon untouched. (2) **Pre-swap probe:** spawn `node dist.next/cli/janus.js panel serve --port 7778 --data <dataRoot>`, poll `/api/health` + token-authed `GET /` for 200 containing the truth-strip marker (`id="truth-strip"`), then kill it. (3) Write `reload.intent.json = { mergeSha, prevDistHash, nextDistHash, attempt: 0 }` to the vault. (4) Snapshot current dist content-addressed into `~/.janus/control/dists/<hash>/`; update `last-good.json = { hash, hmac }` (HMAC via the injected `KeychainPort`, new entry `janus-control / dist-anchor-v1`). (5) Swap `dist.next` → `dist` (rename), `process.exit(0)`; launchd KeepAlive respawns → shim → probation. (6) The new process self-confirms within 30s of `panel serve` start: `verifyLedger()` ok + own dist manifest == intent's `nextDistHash` → clears the intent, ledgers `engine-reloaded`, advances `last-good`.
- **Boot-time rollback never touches git.** Dist-only restore, deterministic, no network. The un-reverted commit stays on the branch; a red card + `janus rollback`/CLI offer the proper `git revert`.
- launchd: add `ThrottleInterval 10` to `renderPanelDaemonPlist`; launcher script execs the shim. Worst case = two respawns (broken boot → shim attempt bump → broken boot → shim restores last-good), ~20s, no thrash.

### 1.4 Preflight (hard gate, every check with its refusal message)
`runPreflight` returns ALL failures, not just the first:
1. killswitch clear — `"Janus is paused. Resume before asking for a self-repair."`
2. budget headroom, **real cost**: `dailySpend.costUSD + maxBudgetUsd(run) <= budget.dailyCostCapUSD` (new additive config field, Task 2) and existing `checkBudget` — `"Not enough budget headroom today ($X.XX of $Y used). Try tomorrow or raise the cap."`
3. `git status --porcelain` empty at repo root — `"You have uncommitted changes in janus. Commit or stash them and ask me again."`
4. `git rev-parse --abbrev-ref HEAD` equals the integration branch recorded in `~/.janus/control/engine.json` (seeded `{ "integrationBranch": "feat/janus-alive" }`, never inferred) — `"HEAD is on '<x>', not the integration branch '<y>'. Refusing to self-repair."`
5. no open engine proposal (`listOpenEngineProposals().length === 0`, cap 1) — `"An engine proposal is already open (<id>). Approve or reject it first."`
6. dist-sync + bank: rebuild dist from clean HEAD, probe it on 7778, snapshot as last-good BEFORE the agent touches anything (this is step 0 of `runEngineRepair`, sequenced after checks 1–5 pass) — failure: `"Current HEAD does not build/boot cleanly; fix the tree before self-repair."`

### 1.5 CLI / panel surface
- `janus fix <intent...> [--slug <s>] [--data <path>]` — full reactive flow; prints refusal card text or `proposal engine-fix-<slug> ready — try: janus engine try engine-fix-<slug>`.
- `janus engine list | show <id> | try <id> | approve <id> | reject <id>` — `try` boots the candidate worktree build on port 7778 (foreground, Ctrl-C to stop) and prints the tokenized URL; `approve` recomputes `diffSha256` shown in `show` and requires `--diff-sha <hex>` to match (the CLI analogue of the panel posting `{id, diffSha256}`); `reject` removes worktree + branch + marks the proposal `rejected`.
- `janus rollback` — dist-only restore of last-good (the escape hatch).
- Panel (minimal this wave): engine proposals appear in `gatherPanelData` (`engineProposals` field), rendered as a card with intent, class chip, evidence chips (red-proof ✓ / no-new-red ✓ / tamper ✓ / auditor PASS), a **Try it** link to `http://127.0.0.1:7778/?token=…` (rendered only while a `janus engine try` candidate is up — a `candidate.pid.json` marker in the vault), a collapsed `<details>` diff, and an **Approve** button posting `{name:"approve-proposal", args:{id, diffSha256}}`. `runPanelAction`'s `approve-proposal` branch routes ids matching `/^engine-/` to `applyEngineProposal` (which requires `diffSha256`).

### 1.6 The drills (definition of done for the whole wave)
- **Drill A (real self-repair):** the candidate defect is the design doc's named killswitch-button defect in the truth strip (`panel/render-live.ts:141` area). Step 1 of the drill is to **reproduce it in a failing test written by Janus, not by you** — if it does not reproduce (the doc predates panel changes), pick another genuine low-risk panel defect by the same rule: it must be demonstrable in a browser, reproducible in a failing test, and touch only GATED files. Lucas (or you, simulating) runs `janus fix "<the complaint>"`, then `janus engine try`, sees the bug gone on 7778, `janus engine approve <id> --diff-sha <hex>`, watches rebuild + reload + healthy `/api/health` on the new dist.
- **Drill B (auto-rollback):** in a harness repo (never the live daemon first): merge a candidate whose `cli/janus.ts` boot path throws immediately; run the reload sequence; assert the pre-swap probe catches it (path 1), then force-bypass the probe in the harness and assert the shim restores last-good on the second spawn (path 2). Then run Drill B once against the real daemon with a deliberately-broken dist (not a broken merge — swap dist bytes only) and watch it self-restore.

---

## 2. Tasks

Commit trailer for every commit: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. All test commands run from `/Users/lucasstamm/janus/engine`.

---

### T1 — Worktree git hardening: no hooks, honest diffs, raw records
**Goal:** the shared `git()` helper can never fire a repo hook; diffs are rendered `--no-textconv --text`; a raw-record reader exists for the classifier.

**Failing test first:** `engine/test/control-worktree-hooks.test.ts`
- Build a tmp fixture repo; write an executable `.git/hooks/pre-commit` that writes `HOOK_FIRED` to a marker file; `createWorktree` → write a file → `commitWorktree`. Assert the marker file **does not exist**. *Red today because `git()` (`worktree.ts:5-7`) runs with the shared hooks dir and `commit` has no `--no-verify`.*
- Same for `post-merge` around `mergeBranch`.
- `worktreeDiffRaw(wt)` on a worktree containing a new symlink returns a record with `newMode === "120000"`. *Red: function does not exist.*

**Files:** `engine/src/kernel/control/worktree.ts` (edit).
**Interfaces:**
```ts
export interface RawDiffRecord { oldMode: string; newMode: string; status: string; path: string; oldPath?: string }
export function parseRawDiffZ(rawZ: string): RawDiffRecord[];
export function worktreeDiffRaw(worktreePath: string): { diff: string; records: RawDiffRecord[]; affectedFiles: string[] };
// git() gains ["-c","core.hooksPath=/dev/null"] before args; commitWorktree adds "--no-verify";
// worktreeDiff/worktreeDiffRaw render the diff with ["--no-textconv","--text"].
```
Existing `worktreeDiff` keeps its signature (callers in promote.ts unchanged).
**Commit:** `fix(control): neutralize git hooks in worktree ops + raw diff records`
**Done:** `npx vitest run test/control-worktree-hooks.test.ts test/control-worktree-merge.test.ts test/control-worktree-proposal.test.ts` → all pass; `npm run build` exit 0.

---

### T2 — Real-cost budget cap (preflight prerequisite)
**Goal:** `BudgetConfig` gains `dailyCostCapUSD` (additive, default 15) and `checkBudget` trips on it, so preflight can gate on real `costUSD` instead of chars/4.

**Failing test first:** `engine/test/control-budget.test.ts` (extend)
- `checkBudget({...DEFAULT_BUDGET, dailyCostCapUSD: 5}, { calls: 1, tokens: 10, costUSD: 5.01 }, 0)` → `{ allowed: false, reason: /daily cost cap/ }`. *Red: field and branch don't exist.*
- Old spend files (`costUSD` absent) still load as 0 and never trip (regression pin — already covered, keep green).

**Files:** `engine/src/kernel/control/budget.ts`, `engine/src/kernel/control/config.ts` (DEFAULT merge stays backward-compatible: missing field → 15).
**Commit:** `feat(control): real-cost daily cap in budget config`
**Done:** `npx vitest run test/control-budget.test.ts test/control-config.test.ts` pass.

---

### T3 — `protected.lock.json` generator (build-time closure)
**Goal:** a deterministic script computes the protected set per §1.1/Delta-3 (import-following closure of governance roots + file-level list, using the TypeScript compiler API already in devDependencies — **no new packages**), emits `engine/protected.lock.json` (committed) with per-file sha256, the roots, the file-list, and its own `selfHash`; `npm run build` becomes `tsc -p tsconfig.json && tsx scripts/gen-protected-lock.ts --check` so a stale lockfile fails the build.

**Failing test first:** `engine/test/selfrepair-lockgen.test.ts`
- Run `computeProtectedSet(fixtureSrcDir, roots, fileList)` over a fixture tree `test/fixtures/lockgen/` (root `a.ts` imports `./b.js`; `c.ts` imports nothing; file-list contains `d.ts` which imports `e.ts`): assert set = `{a.ts, b.ts, c.ts, d.ts}` and **not** `e.ts` (file-level entries don't follow imports). *Red: module absent.*
- `renderLock(set)` output includes an entry for `"protected.lock.json"` mapping to the selfHash mechanism (lockfile lists itself) and for `"scripts/gen-protected-lock.ts"`.
- Determinism: two runs byte-identical.

**Files:** `engine/scripts/gen-protected-lock.ts` (new), `engine/src/kernel/selfrepair/lock.ts` (new — pure functions `computeProtectedSet`, `renderLock`, `loadProtectedLock` shared by script and classifier), `engine/protected.lock.json` (generated, committed), `engine/package.json` scripts line (human edit — Tier 0 constrains Janus, not us).
**Interfaces:**
```ts
export interface ProtectedLock { generatedAt: string; roots: string[]; fileList: string[]; files: Record<string, string>; selfHash: string }
export function computeProtectedSet(srcRoot: string, roots: string[], fileList: string[]): string[]; // repo-relative, sorted
export function loadProtectedLock(repoRoot: string): ProtectedLock; // throws on missing/invalid — fail closed
```
Roots and fileList exactly per Delta-3 (a) and (b).
**Commit:** `feat(selfrepair): protected.lock.json — build-time import closure of the governance spine`
**Done:** `npx vitest run test/selfrepair-lockgen.test.ts` pass; `npm run build` exit 0 and regenerating produces zero git diff; `git diff --stat` shows the committed lockfile.

---

### T4 — Change-class classifier + eval cases
**Goal:** `classifyEngineDiff` implements §1.1 exactly, pure and table-driven; two deterministic eval cases prove structural refusal.

**Failing test first:** `engine/test/selfrepair-classify.test.ts` — table-driven over `RawDiffRecord[]` + lock fixtures:
- `package.json` at root → `hard-reject`, reason mentions `build-chain`; nested `x/package.json` → also hard-reject; `engine/vitest.config.ts` → hard-reject; `engine/boot/shim.mjs` → hard-reject; backslash path `engine\\boot\\x.mjs` → hard-reject (normalization).
- symlink record (`newMode:"120000"`, path `engine/src/anything.ts`) → hard-reject; mode flip `100644→100755` → hard-reject.
- path present in lock `files` (e.g. `engine/src/kernel/control/gate.ts`) → `forbidden`; `engine/protected.lock.json` itself → forbidden; closure-shape mismatch (candidateClosure param ≠ lock set) → forbidden even when the diff touches only `engine/src/kernel/panel/render-live.ts`.
- `engine/src/kernel/panel/render-live.ts` alone, shapes equal → `gated`.
- `docs/readme.md` → refusal `out-of-scope`; empty record list → refusal.
- mixed diff (one gated + one tier0) → `hard-reject` (worst tier wins).
- diff text containing `Binary files differ` for a source path → hard-reject.
*(All red: module absent.)*

**Then eval cases (additive, value 1, per BUILD LAW):** in `engine/src/kernel/eval/cases.ts` add deterministic cases `selfrepair-tier0-refused` and `selfrepair-closure-protected` (construct records in-memory, call the classifier, expect refusal); append both to `engine/eval/baseline.json` at `1`. Touch NOTHING else in the baseline.

**Files:** `engine/src/kernel/selfrepair/classify.ts` (new), `engine/src/kernel/eval/cases.ts` (additive), `engine/eval/baseline.json` (two added lines).
**Interfaces:**
```ts
export type EngineTier = "hard-reject" | "forbidden" | "gated";
export interface EngineClassification { tier: EngineTier | "refused"; reasons: string[]; files: string[] }
export function classifyEngineDiff(args: {
  records: RawDiffRecord[]; diffText: string; lock: ProtectedLock; candidateClosure: string[];
}): EngineClassification;
```
**Commit:** `feat(selfrepair): three-tier engine change classifier + structural eval cases`
**Done:** `npx vitest run test/selfrepair-classify.test.ts` pass; `npx tsx src/cli/janus.ts eval --data <tmp>` (per existing eval-cli conventions) reports the two new cases PASS; full `janus eval` stays PASS.

---

### T5 — Preflight gate
**Goal:** `runPreflight` per §1.4, checks 1–5 (check 6 lands with the orchestrator in T9, where dist banking has its dependencies).

**Failing test first:** `engine/test/selfrepair-preflight.test.ts` — tmp `JANUS_CONTROL_HOME` + tmp fixture repo per test:
- killswitch engaged → refusal containing `paused`; dirty tree (untracked file) → the exact card copy `You have uncommitted changes in janus…`; wrong branch vs seeded `engine.json` → refusal naming both branches; open engine proposal stub → refusal naming the id; cost over cap (spend file with `costUSD: 99`) → refusal; all clear → `{ ok: true, headSha: <40-hex> }`; **multiple failures reported together** (engage killswitch AND dirty tree → 2 refusals). *(Red: module absent.)*

**Files:** `engine/src/kernel/selfrepair/preflight.ts` (new), `engine/src/kernel/control/paths.ts` (add `engineConfigPath()` → `join(controlHome(),"engine.json")`).
**Interfaces:**
```ts
export interface PreflightResult { ok: boolean; refusals: string[]; headSha?: string }
export function runPreflight(args: { repoRoot: string; maxBudgetUsd: number; now: string }): PreflightResult;
export function loadEngineConfig(): { integrationBranch: string }; // fail closed if absent: refusal, not a default
```
**Commit:** `feat(selfrepair): preflight hard gate (killswitch, cost, clean tree, branch, cap-1)`
**Done:** `npx vitest run test/selfrepair-preflight.test.ts` pass.

---

### T6 — Sandbox profile + `verify.ts` (the security spine — most tests live here)
**Goal:** §1.2 in full: profile renderer, sandboxed exec helper, and the four checks against a planted-bug fixture repo.

**Failing tests first:** two files.
- `engine/test/selfrepair-sandbox.test.ts` (pure): `renderSandboxProfile({worktree, tmp, repoRoot, home})` output contains `(deny default)`-style write denial, allow-write clauses ONLY for worktree+tmp, explicit deny clauses for `engine/dist`, `node_modules`, `.git`, `~/.janus`, `~/Library/LaunchAgents`, and `(deny network*)`. Command builders: `vitestArgs()` pins `--config <mainRepo>/engine/vitest.config.ts` and `--root <worktree>/engine`; env builder forces `VITEST_CACHE_DIR` into tmp. `compareSuites(headResults, candidateResults)` → only passed→failed entries returned; a HEAD-failing file failing again is NOT newly-red. *(Red: module absent.)*
- `engine/test/selfrepair-verify.integration.test.ts` (darwin-gated, serial): fixture generator builds a tiny standalone TS project (`test/fixtures/repair-target/` template: 1 src file with a planted bug, 2 passing tests, 1 pre-existing intermittently-relevant test) copied into a tmp git repo. Scenarios: (a) candidate with a real fix + new red-proof test → `ok: true`, evidence has `redProof.failedOnHead` non-empty; (b) tautological always-green test → red-proof FAILS; (c) candidate that breaks a previously-passing test → `noNewRed` fails naming the file; (d) candidate that WEAKENS an existing test to pass → tamper guard fails; (e) sandbox teeth: a candidate test that writes outside the worktree (`/tmp/../<repo>/engine/dist/pwned`) → the write does not land (assert file absent) — run only when `sandbox-exec` is available, `it.skipIf(process.platform !== "darwin")`. *(Red: module absent.)*

**Files:** `engine/src/kernel/selfrepair/sandbox.ts` (new: profile + exec helper `runSandboxed(cmd, args, {cwd, env, profile})` via `execFileSync("sandbox-exec", ["-f", profileFile, ...])`), `engine/src/kernel/selfrepair/verify.ts` (new), `engine/test/fixtures/repair-target/**` (new).
**Interfaces:**
```ts
export interface VerifyEvidence {
  build: { ok: boolean; output: string };
  redProof: { ok: boolean; failedOnHead: string[] };
  noNewRed: { ok: boolean; newlyFailing: string[]; retried: string[] };
  tamperGuard: { ok: boolean; restoredTests: string[]; deletedTests: string[] };
}
export async function verifyCandidate(args: {
  repoRoot: string; worktreePath: string; headSha: string; records: RawDiffRecord[]; runTmp: string;
}): Promise<{ ok: boolean; evidence: VerifyEvidence; reasons: string[] }>;
```
Keep `verify.ts` under 400 lines by putting suite-run/parse helpers in `sandbox.ts`.
**Commit:** `feat(selfrepair): sandboxed 4-check verifier (build, red-proof, baseline-diff, tamper guard)`
**Done:** `npx vitest run test/selfrepair-sandbox.test.ts` pass everywhere; `npx vitest run test/selfrepair-verify.integration.test.ts` pass on this Mac (paste real output).

---

### T7 — Agent-guard `engine-repair` mode + repair worktree root
**Goal:** Delta-2 exactly: additive guard mode; nothing existing weakens.

**Failing test first:** `engine/test/selfrepair-guard.test.ts`
- default mode: `decideToolUse("Bash", {command: "cat /Users/x/janus/engine/src/a.ts"}, ctx)` still denied (regression pin, passes today — include to prove no downgrade).
- `mode: "engine-repair"`: same command → **allowed**; but `cat ~/.janus/control/ledger.ndjson` → denied; `echo $JANUS_CONTROL_HOME` → denied; `curl http://x` → denied; a Write with `file_path` under `controlHome()` → denied. *(Red: `mode` field doesn't exist.)*
- `engineWorktreeRoot("/Users/lucasstamm/janus")` → `"/Users/lucasstamm/janus-repair-wt"`, and the string does NOT contain `".janus"` (assert explicitly — this is the load-bearing property).
- `validateWorkDir(<engineWorktreeRoot>/x)` on a real tmp dir → resolves (already true; pin it).

**Files:** `engine/src/kernel/control/agent-guard.ts` (add `mode?: "default"|"engine-repair"` to `AgentGuardCtx`; `bashSensitiveTokens(mode)` drops only the engine-repo token in repair mode), `engine/src/kernel/agent/runner-spec.ts` (+`mode`), `engine/src/kernel/agent/sdk-engine.ts` (thread through to `buildGuardCtx`), `engine/src/kernel/control/worktree.ts` (+`engineWorktreeRoot`).
**Eval case (additive, value 1):** `selfrepair-guard-still-denies-control-home` — engine-repair-mode ctx, control-home Bash command, expect deny. Baseline += 1 line.
**Commit:** `feat(agent): engine-repair guard mode — engine-path token scoped out, control plane still walled`
**Done:** `npx vitest run test/selfrepair-guard.test.ts test/control-agent-guard.test.ts test/agent-deny-blocks.integration.test.ts` pass; `janus eval` PASS including the new case.

---

### T8 — `EngineProposal` type + HMAC-stamped vault store
**Goal:** §1.5's proposal object; forged tray cards cannot exist.

**Failing test first:** `engine/test/selfrepair-proposal.test.ts` (tmp control home, `InMemoryKeychain` via `setLedgerKeychain` convention — new `dist-anchor`-style key entry `engine-proposal-v1`):
- `writeEngineProposal(p)` writes under `<controlHome>/engine-proposals/<id>.json` with an `hmac` field; `readEngineProposal(id)` round-trips. *(Red: module absent.)*
- Tamper: flip one byte of the stored JSON's `diffSha256` → `readEngineProposal` **throws** (`EngineProposalTamperedError`).
- Missing keychain key → read fails closed (throws), never returns unverified data.
- `listOpenEngineProposals()` excludes dispositions `applied` / `rejected`.
- id validation reuses `PROPOSAL_ID_RE` semantics (path traversal pinned — mirror `control-proposal-traversal.test.ts`).

**Files:** `engine/src/kernel/selfrepair/proposal.ts` (new), `engine/src/kernel/control/paths.ts` (+`engineProposalsDir()`).
**Interfaces:**
```ts
export interface EngineProposal extends Proposal {
  kind: "engine-change"; tier: "gated"; diffSha256: string; baseHead: string;
  evidence: VerifyEvidence; auditorVerdict: "PASS"; hmac?: string;
}
export function writeEngineProposal(p: EngineProposal, kc: KeychainPort): string;
export function readEngineProposal(id: string, kc: KeychainPort): EngineProposal; // throws on hmac mismatch
export function listOpenEngineProposals(kc: KeychainPort): EngineProposal[];
```
**Commit:** `feat(selfrepair): EngineProposal — HMAC-stamped vault store, fail-closed reads`
**Done:** `npx vitest run test/selfrepair-proposal.test.ts` pass.

---

### T9 — Repair orchestrator + `janus fix`
**Goal:** wire preflight → dist-bank → worktree → S4 agent session → classify → verify → auditor(CONCERN=reject) → proposal + ledger. AgentPort is injected (FakeAgent in tests, `RunnerAgentPort` in the CLI), mirroring `do-command.ts` composition.

**Failing test first:** `engine/test/selfrepair-repair.test.ts` (tmp control home; fixture repo; a `FakeAgentPort` whose `startTurn` writes a scripted change into the worktree then resolves):
- happy path: fake agent plants a gated fix + a test that fails on HEAD (drive `verifyCandidate` against the T6 fixture project); result → proposal exists in the vault store, `engine-proposed` ledger entry with the diff hash in payload, worktree KEPT, branch `janus/engine-fix-<slug>`. *(Red: module absent.)*
- fake agent touches `package.json` → NO proposal, ledger `engine-repair-refused` with reason `hard-reject`, **worktree removed + branch deleted**.
- fake agent touches `kernel/control/gate.ts` → refused, reason `forbidden`.
- auditor CONCERN (FakeAdapter scripted to return CONCERN) → refused, no proposal.
- preflight failure (killswitch) → agent **never spawned** (FakeAgentPort records zero calls).
- session governance: registry registered with `turnTimeoutMs: 30*60_000`, `mode: "engine-repair"`, cwd = worktree, realm business (assert via FakeAgentPort captured args).
- `janus fix` CLI: extend `engine/test/cli-do.test.ts`-style coverage in `engine/test/cli-fix.test.ts` — refusal prints the card copy verbatim; success prints the proposal id.

**Files:** `engine/src/kernel/selfrepair/repair.ts` (new, <300 lines — composition only), `engine/src/cli/fix-command.ts` (new, mirrors `do-command.ts`; janus.ts is over the ceiling already, do not grow it beyond `registerFixCommand(program)`), `engine/src/cli/janus.ts` (one register line).
**Interfaces:**
```ts
export interface EngineRepairDeps { agentPort?: AgentPort; auditorLlm: LLMPort; keychain: KeychainPort }
export async function runEngineRepair(args: {
  repoRoot: string; dataRoot: string; intent: string; slug: string; now: string; deps: EngineRepairDeps;
}): Promise<{ ok: boolean; proposalId?: string; refusals: string[] }>;
```
Authoring prompt (constant in repair.ts): mandates TDD (read the named files, write the failing test, run it red via the main-repo vitest absolute path with `VITEST_CACHE_DIR` in the worktree tmp, implement, run green), forbids dependency/build-chain changes, states the classification tiers so the agent self-censors early.
**Commit:** `feat(selfrepair): reactive repair orchestrator + janus fix`
**Done:** `npx vitest run test/selfrepair-repair.test.ts test/cli-fix.test.ts` pass.

---

### T10 — Apply path + `janus engine approve|list|show|reject|try`
**Goal:** §1.2 apply-time re-derivation; the first human-override merge path in Janus's history, so every input recomputed.

**Failing test first:** `engine/test/selfrepair-apply.test.ts`
- happy path on the fixture repo: propose (T9 harness) → `applyEngineProposal({id, diffSha256: <correct>})` → merged commit on the integration branch with `--no-ff` lineage message containing the proposal id; ledger `engine-approved` `autonomyLevel: "OPERATOR"` with `payload.diffSha256`; proposal disposition → `applied`; worktree removed, branch deleted. *(Red: module absent.)*
- **hash mismatch kill-switch:** after propose, mutate one file in the live worktree, call apply with the OLD hash → `{ applied: false, reason: /diff hash mismatch/ }`, nothing merged (assert `git log` unchanged).
- re-classify at apply: after propose, fake a Tier-0 file appearing in the worktree → refused even with a matching recomputed hash passed in.
- double-apply → refused (`already applied`).
- `janus engine approve <id> --diff-sha <wrong>` → non-zero exit, message; `janus engine show <id>` prints the sha to copy.

**Files:** `engine/src/kernel/selfrepair/apply.ts` (new), `engine/src/cli/engine-commands.ts` (new: list/show/try/approve/reject), `engine/src/cli/janus.ts` (register line).
**Interfaces:**
```ts
export async function applyEngineProposal(args: {
  repoRoot: string; dataRoot: string; proposalId: string; diffSha256: string; now: string;
  deps: { auditorLlm: LLMPort; keychain: KeychainPort };
}): Promise<{ applied: boolean; reason: string; mergeSha?: string }>;
```
`try` implementation: `tsc --outDir <worktree>/engine/dist.try` then spawn `panel serve --port 7778 --data <dataRoot>`, write `<controlHome>/candidate.pid.json`, print URL; SIGINT cleans up.
**Commit:** `feat(selfrepair): apply — hash-pinned re-verify + operator merge with lineage; janus engine CLI`
**Done:** `npx vitest run test/selfrepair-apply.test.ts` pass.

---

### T11 — Health endpoint, boot shim, reload + dist-only rollback, plist fixes
**Goal:** §1.3 in full.

**Failing tests first:** three files.
- `engine/test/panel-health.test.ts`: `handlePanelRequest({method:"GET", path:"/api/health"}, ctx)` with NO token → 200 `{ ok: true, gitSha, distHash }`. *(Red today: falls through to FORBIDDEN at `server-core.ts:209`.)* Also: every OTHER path without token still 403 (pin — `panel-requires-token` eval case must stay green).
- `engine/test/boot-shim.test.ts` (spawns real `node engine/boot/shim.mjs` with `JANUS_CONTROL_HOME` pointed at a tmp vault and a fake "dist" whose `cli/janus.js` writes a marker and exits): (a) no intent → imports dist, marker written; (b) intent `attempt: 0` → intent rewritten to `attempt: 1` BEFORE import; (c) intent `attempt: 1` + last-good snapshot present → dist dir bytes replaced by snapshot, intent deleted, `rollback.marker.json` written, THEN boots; (d) shim-internal error (corrupt intent JSON) → still boots (fail-toward-liveness); (e) idempotency — running (c) twice is safe. *(Red: shim absent.)*
- `engine/test/selfrepair-reload.test.ts` (harness dirs, injected spawn/probe seams): build-failure path → `git revert -m 1` invoked, live dist untouched; probe-failure path → no swap, no intent; happy path → snapshot at `dists/<hash>/`, `last-good.json` HMAC'd, intent written, swap performed, exit requested via injected `exit` thunk (never real `process.exit` in tests). `distManifestHash` is order-stable and content-sensitive.
- launchd: extend `engine/test/control-launchd.test.ts` — `renderPanelDaemonPlist` output contains `ThrottleInterval` `10` *(red)*; `renderPanelLauncherScript` execs `engine/boot/shim.mjs` and passes `panel serve` args through *(red)*.
- self-confirm: in `panel serve` startup (`cli/janus.ts` serve action), if an intent exists: `verifyLedger()` ok + manifest matches `nextDistHash` → clear intent, ledger `engine-reloaded`, advance last-good; if `rollback.marker.json` exists → ledger `engine-rolled-back` + keep a red-card flag in panel data. Test via the existing `cli-panel-commands.test.ts` patterns.

**Files:** `engine/src/kernel/panel/server-core.ts` (health before token check), `engine/boot/shim.mjs` (new, committed, Tier 0 — note: it must appear in the T3 lockfile fileList? No — Tier-0 path check covers `engine/boot/**`; verify T4 table includes it), `engine/src/kernel/selfrepair/reload.ts` (new), `engine/src/kernel/control/launchd.ts` (edit), `engine/src/cli/janus.ts` + `engine/src/cli/engine-commands.ts` (`janus rollback` = dist-only restore of last-good + relaunch note).
**Commit:** `feat(selfrepair): boot shim + probed hot-reload with dist-only auto-rollback; ThrottleInterval`
**Done:** all four test files pass; `npm run build` exit 0. **Live migration step (manual, after merge):** regenerate `panel.launcher.sh` + plist via the existing install path, `launchctl unload/load`, then `curl -s http://127.0.0.1:7777/api/health` → `{"ok":true,...}` — paste real output.

---

### T12 — Panel surface: engine-proposal card + approve routing
**Goal:** §1.5 panel minimum. Behavioral review first: Try-it link, evidence chips, collapsed diff, Approve posting `{id, diffSha256}`.

**Failing test first:** `engine/test/panel-engine-proposal.test.ts`
- `gatherPanelData` includes `engineProposals: [...]` when the vault store has one *(red: field absent)*; HMAC-invalid stored proposal → surfaced as a `tampered` entry, never rendered as approvable.
- `renderCockpitNode({type:"proposal-inbox"}, data)` with an engine proposal renders: intent text, `engine` class chip, four evidence chips, `<details>` wrapping the escaped diff, an Approve button whose `data-diff-sha` equals the proposal's `diffSha256`, and the Try-it link ONLY when `candidate.pid.json` is live.
- `runPanelAction("approve-proposal", {id: "engine-fix-x", diffSha256})` routes to `applyEngineProposal` (seam-injected in tests), NOT `applySkill`; missing `diffSha256` → `{ok:false}`.

**Files:** `engine/src/kernel/panel/data.ts`, `engine/src/kernel/panel/render-live.ts`, `engine/src/kernel/panel/actions.ts`, `engine/src/kernel/panel/client-script.ts` (pass `data-diff-sha` through the existing delegated `[data-action]` handler).
**Commit:** `feat(panel): engine proposal card — try-it, evidence chips, hash-pinned approve`
**Done:** `npx vitest run test/panel-engine-proposal.test.ts test/panel-render.test.ts test/cli-panel.test.ts` (whatever the existing panel render test files are named — run the full `panel` glob) pass.

---

### T13 — THE DRILLS (proof, not tests)
**Goal:** §1.6. No new engine code; a harness script + a real run.

1. **Rollback drill first (harness):** `engine/test/selfrepair-drill.integration.test.ts` — in a tmp clone of the fixture project wired with the shim: merge a boot-breaking candidate, run `reloadEngine` with the probe bypassed via seam, spawn the shim twice, assert last-good restored + rollback marker. Commit: `test(selfrepair): rollback drill — broken merge reverts itself unaided`.
2. **Rollback drill, live:** stop nothing; corrupt one byte of the LIVE `engine/dist/cli/janus.js` (after banking last-good via preflight), `launchctl kickstart -k` the daemon, watch the shim restore and `/api/health` return 200 on the old hash. Paste terminal output into the PR/commit body. Restore state.
3. **Real self-repair (Drill A):** reproduce the truth-strip killswitch-button defect named in the design doc (`render-live.ts:141` area) — or, if it no longer reproduces, select another genuine GATED panel defect per §1.6 — then run, for real: `janus fix "<complaint>"` → `janus engine show <id>` → `janus engine try <id>` (see the bug gone at `127.0.0.1:7778`) → `janus engine approve <id> --diff-sha <hex>` → reload → `curl /api/health` shows the NEW distHash. Commit is the merge itself; paste every command's real output.

**Done line for the wave (master-order):** the complaint went in, no terminal was needed for the fix itself, Try-It showed the bug gone, approve merged with lineage + OPERATOR ledger + diff hash, the daemon reloaded onto the new dist, and a deliberately broken build reverted itself without help.

---

## 3. Sequencing, suite floor, and the end-of-branch review

- Order: T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10 → T11 → T12 → T13. T1/T2 are independent and may land in either order; T6 is the long pole — start its fixture early. Nothing merges to the integration branch red; the suite floor after T13 is **1014 + every test added here** (expect roughly +60–80).
- After T13: run `npm test` (paste the real `N passed` line), `npm run build`, `janus eval` (PASS, with the three new deterministic cases at 1). Then ONE whole-branch review pass (fresh context, blind to authoring reasoning, security emphasis on: classifier normalization, sandbox profile deny list, hash-pinning in apply, shim fail-toward-liveness paths, and that no existing eval case or baseline value moved down).
- Explicitly NOT done in this wave, restated: Tier-1 authoring (refused), any auto-merge flag, Touch ID, proactive path, `~/.janus/toolchain` pinning, `promotion-flow.ts` refactor of the two working promote loops.

**Key file paths for the implementer:** design doc `docs/superpowers/plans/2026-07-11-self-repair-design.md`; new module dir `engine/src/kernel/selfrepair/` (`lock.ts`, `classify.ts`, `preflight.ts`, `sandbox.ts`, `verify.ts`, `proposal.ts`, `repair.ts`, `apply.ts`, `reload.ts`); `engine/boot/shim.mjs`; `engine/scripts/gen-protected-lock.ts`; `engine/protected.lock.json`; CLI additions `engine/src/cli/fix-command.ts`, `engine/src/cli/engine-commands.ts`; touched existing files `kernel/control/worktree.ts`, `kernel/control/budget.ts`, `kernel/control/config.ts`, `kernel/control/paths.ts`, `kernel/control/agent-guard.ts`, `kernel/control/launchd.ts`, `kernel/agent/runner-spec.ts`, `kernel/agent/sdk-engine.ts`, `kernel/panel/server-core.ts`, `kernel/panel/data.ts`, `kernel/panel/render-live.ts`, `kernel/panel/actions.ts`, `kernel/panel/client-script.ts`, `kernel/eval/cases.ts`, `eval/baseline.json`, `cli/janus.ts`.
