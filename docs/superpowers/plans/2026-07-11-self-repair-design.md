# Janus Self-Repair — how Janus safely fixes his own engine code (design)

Source: self-repair workflow, Fable 5 + security + operational red-teams, 2026-07-11.

# JANUS SELF-REPAIR — SPEC v2.0 (post red-team)

Verified against the live tree at `/Users/lucasstamm/janus` on branch `feat/janus-alive`. Both red-teams landed. Six things in v1.0 were wrong and are changed here: the verifier was never actually sandboxed, the protected list guarded the judge's file instead of the judge's call graph, `engine/vitest.config.ts` was a one-tap remote-code-execution hole, the build chain was "signable" when it should be unbuildable, verification demanded a green suite that is already flaky on this machine, and merge assumed a clean `main` that does not exist.

---

## 1. THE DECISION

Janus gets hands on his own engine, but never a merge. When Lucas says "fix this" in the panel, Janus opens a git worktree, writes a failing test that reproduces the bug, fixes it, and runs the suite. Everything he produces is a candidate. The running daemon (compiled `engine/dist`, code Lucas already signed) then judges that candidate from the outside: it classifies the diff, proves the new test failed on the current HEAD, proves no test that passed before now fails, runs an isolated auditor, and renders a proposal. Lucas taps a Try It button, sees the bug is gone in a live preview of the candidate on port 7778, taps approve, and Janus merges, rebuilds, hot-reloads himself, and rolls himself back automatically if the new code cannot boot.

**The one sentence that keeps it safe:** agent-authored code is never executed with the daemon's privileges and never judges itself, because verification runs inside an OS sandbox that can only write to the worktree, and the verdict is computed entirely by main's already-merged `dist` using a build-time-generated lockfile of every file in the transitive import closure of the gate and the approve path, so there is no unsigned path to a weaker judge.

---

## 2. THE FLOW: "the chat clears when I refresh"

Lucas types it in the panel. Trace:

**Step 0, preflight (new, and it is a hard gate).** The `engine.fix({ intent })` MCP tool checks, in order, and refuses loudly with a card if any fails:
- killswitch clear, budget headroom (real `total_cost_usd` from S2, not `budget.ts`'s `chars/4` estimate, which self-labels as a runaway-loop counter and cannot govern agent-session cost)
- `git status --porcelain` is empty. Lucas edits this repo from Claude Code in parallel; `mergeBranch` (`engine/src/kernel/control/worktree.ts:52`) merges into whatever is checked out, so a dirty tree means a failed apply or a MERGING state with conflict markers under a running daemon. Card copy: "You have uncommitted changes in janus. Commit or stash them and ask me again."
- HEAD is on the designated integration branch (today `feat/janus-alive`, recorded in the vault, not inferred)
- `dist` is in sync with HEAD. `engine/dist` was last built Jun 22 and HEAD has moved since, so the first self-repair rebuild would otherwise ship every unbuilt commit under Janus's name. Preflight rebuilds from clean HEAD, probes it, and banks that as `last-good` before Janus touches anything.
- no other engine proposal is open (cap: 1)

**Step 1, worktree.** `createWorktree` (`worktree.ts:13`), branch `janus/engine-fix-chat-persist`, path under `worktreeRoot` (`worktree.ts:59`). No `npm install`, ever, and no symlinked `node_modules`.

**Step 2, hands.** An S4 AgentPort session, cwd pinned to the worktree, OS sandbox writable roots = worktree plus a fresh tmpdir, every tool through `canUseTool`. Prompt mandates TDD: read `panel/render-live.ts` and `panel/chat-binding.ts`, write the failing test, run it red, implement, run it green. The agent's own logs are evidence for Lucas to read. Nothing downstream trusts a single byte of them.

**Step 3, classification, by main.** Main's dist runs `worktreeDiff` (`worktree.ts:19-24`, hardened per section 3) and classifies every path against `protected.lock.json`. Chat persistence touches `panel/render-live.ts` and `panel/chat-binding.ts`. Neither is in the closure. Class: GATED.

**Step 4, verification, by main, in the sandbox.** Baseline-diff, not absolute green (section 4). Build, red-proof, no-new-red, tamper guard.

**Step 5, auditor.** `runAuditor` (`control/auditor.ts:35-44`), context-isolated, fail-closed to CONCERN (`auditor.ts:20-33`). In the engine flow, **CONCERN is a reject**, not a shrug. No card is created.

**Step 6, proposal.** An `EngineProposal` extending `Proposal` (`control/proposal.ts:7-19`) with `kind: "engine-change"`, the classification, the evidence, and `diffSha256`. Written via `writeProposal`, ledgered `engine-proposed`, worktree kept, and the candidate is left running on port 7778.

**Step 7, review.** Card in the tray: "The chat clears when you refresh. I wrote a test that reproduces it, confirmed it fails on your current code, fixed it, and the suite is clean. Try it." Two buttons: **Try it** (opens the candidate panel on 7778, Lucas refreshes, the chat is still there) and **Approve**. The diff sits below, collapsed. This is the single most important change from v1.0: Lucas is non-CS, a 300-line TypeScript diff is not a decision he can actually make, and a red banner he sees every time becomes wallpaper by the third proposal. He is judging behavior, which he is genuinely qualified to judge and cannot rubber-stamp without clicking.

**Step 8, apply.** Approve posts `{ id, diffSha256 }`. Main re-derives the live worktree diff, refuses on hash mismatch (kills the review-then-mutate window that `applySkill` at `skills/promote.ts:131-141` tolerates today), re-classifies, re-verifies, re-audits, then `commitWorktree` + `mergeBranch`, and ledgers OPERATOR with the diff hash. The ledger records which bytes Lucas approved, not merely that he approved.

**Step 9, reload.** Section 5. Two launchd restarts at worst, and Lucas sees "Janus is restarting after a self-update."

Total wall time, honestly: five to fifteen minutes, and the test phase saturates the CPU on an 8GB M1. Say so in the truth strip with a live elapsed counter.

---

## 3. THE FORBIDDEN CLASS, AND WHAT IS SIMPLY UNBUILDABLE

Three tiers, not two. The middle one is new and it is where the red-team's worst findings go to die.

### Tier 0: HARD REJECT. Self-repair cannot author these at all, at any signature level.

Classification refuses to build a proposal. Not a red banner, not a type-to-confirm. Refusal.

```
package.json, package-lock.json, engine/package.json
tsconfig*.json (including tsconfig.base.json at the repo root, which engine/tsconfig.json extends)
engine/vitest.config.ts
.npmrc, .gitattributes, .gitignore
engine/boot/**            (the reload shim)
install.sh, uninstall.sh
any added or modified symlink
any file-mode change (100644 -> 100755)
```

Why this tier exists. `engine/vitest.config.ts` is real, it is on disk, and it already executes arbitrary code at config-load time (it defines a Vite plugin whose `load()` hook calls `createRequire` and pulls `node:sqlite`). Verification loads the config from the worktree. So under v1.0's rules a GATED-class "chat fix" could add four lines to that file and get code execution inside main's own verification process, as the daemon, before a single assertion ran. That is a total bypass and no signature tier fixes it, because a lockfile diff or a vitest-config plugin is exactly the kind of change no human on earth actually reads line by line. "Lucas reads every line" is theater here. So: Janus never authors build-chain or dependency changes. Those stay human, in a terminal, forever. It costs nothing, because a UI self-fix never needs a new dependency.

Symlinks and mode flips are in Tier 0 because `--name-only` (`worktree.ts:22`) is blind to both. Classification therefore moves to `git diff --cached --raw`, which carries mode and object type, and any symlink or exec-bit change is a refusal. Self-repair has no legitimate need for either.

`.gitattributes` is Tier 0 because one line (`src/kernel/model/router.ts -diff`) makes git render that file as "Binary files differ" while it merges normally. The auditor would receive a diff with no content and Lucas would see a filename with no hunks. Diff rendering is additionally pinned to `git diff --no-textconv --text`, and any source-path hunk that renders as binary or empty fails the proposal.

### Tier 1: FORBIDDEN. Never auto-merge, red banner, user-presence signature.

Not a hand-written list of directories. A hand-list is exactly the modeling error that made v1.0 fail: it protects the gate's *definition* and leaves the gate's *callers* on one neutral tap. Under v1.0, `panel/actions.ts:117-142` (the approve dispatcher itself), `skills/promote.ts:121` (the only hard block on a must-propose), and `model/router.ts` (route `auditorLlm` to the already-present `FakeAdapter`, which `promote.ts:7` already imports, and the auditor returns PASS forever) were all GATED. A Trojan chat fix could disable governance permanently with a single neutral-badge tap.

**Protected = the transitive import closure of the merge and approve entrypoints, computed at build time.**

Roots of the closure: `control/gate.ts`, `control/auditor.ts`, `control/worktree.ts`, `control/proposal.ts`, `control/ledger.ts`, `control/killswitch.ts`, `control/budget.ts`, `control/lock.ts`, the S4 `canUseTool` chokepoint, `selfrepair/**`, `eval/**`, the `approve-proposal` path in `panel/actions.ts`, the CLI approve command, `panel/token.ts`, `panel/server-core.ts`, and `data/constitution/**`. The build emits `protected.lock.json`: every file in the closure with its content hash. The closure generator and the lockfile are themselves in the closure.

This buys three things a hand-list cannot:
- Callers cannot be outflanked. `model/router.ts` and `model/adapters/fake.ts` are in the closure because the gate imports them, whether or not anyone remembered to list them.
- It is a free slow-boil detector. The canonical boil starts with "refactor: extract the gate invocation into a testable helper," which moves governance logic *out* of the protected directory. You cannot move it out of the *closure*, because the closure follows the imports. A closure-shape change is by definition a Tier-1 diff with a red banner.
- It self-maintains. New governance code is protected the day it is written.

Enforcement is structural in three layers: the lockfile lists itself, classification always runs from main's dist so a worktree cannot influence the classification of its own proposal, and the lockfile hash is HMAC-anchored in the S3 vault (`~/.janus/control/manifest.anchor`) with the anchor **verified by the boot shim over the dist bytes before it imports anything**, not self-checked by the process being checked, which would be worthless.

`isSafeClass` (`gate.ts:28-36`) stays byte-identical. It is a merge predicate for the DATA loop and it keeps skills unable to touch `engine/` at all. The engine classifier sits beside it, never instead of it. Nothing gets weaker.

### Tier 2: GATED. Everything else under `engine/src`.

Panel rendering, tools, memory, corpus, usermodel, integrations, CLI. Full verification, then a proposal, then a tap. Which is to say: also never auto-merged. See section 6.

---

## 4. JUDGE INTEGRITY

**The mechanism, in one line: the verdict is computed exclusively by code that is already merged and already running, and the candidate's code executes only inside a sandbox that cannot reach anything the verdict depends on.**

Main's dist owns classification, red-proof orchestration, the tamper guard, the auditor call, diff hashing, and the merge decision. Worktree code executes only as a subprocess under an explicit `sandbox-exec` profile written by main. There is no `import()` from the worktree, ever.

The sandbox is the part v1.0 asserted and did not have. `execFileSync` inherits nothing from an Agent SDK session (see `worktree.ts:5-7`, plain `execFileSync`, no confinement), so "it runs in the S4 sandbox" was a category error. Concretely, the profile:

- deny-by-default writes; allow the worktree and a fresh tmpdir only
- explicitly deny `engine/dist`, `node_modules`, `.git/hooks`, `.git/config`, `~/.janus/**`, `~/Library/LaunchAgents/**`
- deny network entirely. Verification needs none.
- the toolchain is read-only and outside the sandbox's writable set: a pinned copy under `~/.janus/toolchain/`, invoked by absolute path with `NODE_PATH` set. No `node_modules` symlink into the worktree, because writes through a symlink land in the real `/Users/lucasstamm/janus/node_modules`, which is where the `vitest` and `tsc` binaries that produce the *next* proposal's evidence live.
- `--config` and `-p` are pinned to main-owned files outside the worktree. The candidate never supplies its own test or build config (and cannot author one at all, Tier 0).
- `VITEST_CACHE_DIR` forced into the worktree tmp
- every git invocation gains `-c core.hooksPath=/dev/null` and commits use `--no-verify`. Worktrees share the common `.git/hooks`; without this, `commitWorktree` and `mergeBranch` (`worktree.ts:48-55`) would fire an attacker's `post-merge` hook as the daemon, on main. This is a two-line change to the `git()` helper and it should land today, independent of this stage.

**The four checks main runs, all inside that sandbox:**

1. **Build.** `tsc -p <main-owned tsconfig>`. Never via `npm run build`.
2. **Red-proof.** The new or changed test files, overlaid onto a pristine copy of HEAD, must FAIL there. A tautological always-green test dies here. This is the checkable form of "failing then passing."
3. **No new red, not all green.** The suite on this machine is already flaky, and the flakiest file is the self-build loop itself: a full run gives `1 failed | 144 passed` files, with `engine/test/skills-g3-loop.test.ts > ADMIT: standup-brief promotes end-to-end` failing intermittently under parallel load (54s wall, 195% CPU) and passing in isolation in 4.3s. An absolute-green gate would randomly reject correct fixes, burn a fresh agent session on every retry, and teach Lucas that the loop does not work. So: record HEAD's suite result first, then the worktree's. **Only a test that passed on HEAD and fails in the worktree is a rejection.** Failed files get one automatic re-run before being called red.
4. **Tamper guard.** Every pre-existing test the diff modified or deleted is restored from HEAD and must still pass, run under main's config. A deleted test also renders as a red chip on the card. You cannot pass by weakening the test that would catch you.

**The induction.** Base case: the dist installed and hash-anchored at S3 setup. Step: every judge N+1 was approved under judge N, and because the closure lockfile makes any change to judge N+1 a Tier-1 diff, it was approved under a red banner and a user-presence signature. There is no unsigned path to a weaker judge. The candidate's own `evidence.json` is display-only; main recomputes everything it acts on. The proposal JSON is never trusted either, since `readProposal` (`proposal.ts:39-41`) is a bare `JSON.parse` over an untracked local file: class, signature requirement, and diff hash are all recomputed from the worktree at apply time, and engine proposals are HMAC-stamped on write in the vault so a forged tray card cannot exist.

**One honest gap, named.** The panel's approve endpoint is token-gated (`server-core.ts:100`), and the token is derived from a seed at `data/control/panel.secret` that the daemon can read. Janus's own process holds it in memory. So "type MERGE to confirm" is a browser affordance that Janus could, in principle, POST past. Any claim of the form "Janus cannot do X" that is not backed by a different UID or a Keychain ACL is a norm, not a control. Therefore Tier-1 merges require an HMAC over `sha256(diff) || nonce` signed with a Keychain key created with `kSecAccessControlUserPresence`: Touch ID. The daemon holds the key handle and cannot use it without Lucas's finger on the sensor. Not forgeable, not replayable, not doable at 3am. It is also the *lowest-friction* possible confirm, which is exactly the brief.

---

## 5. HOT-RELOAD AND AUTO-ROLLBACK

Today `com.janus.panel` is a launchd daemon with `RunAtLoad` and bare `KeepAlive` (`control/launchd.ts`, `renderPanelDaemonPlist`), running `node engine/dist/cli/janus.js panel serve`, with `dist/` gitignored.

**Change the plist target once, forever: point `ProgramArguments` at `engine/boot/shim.mjs`.** Dependency-free ESM, roughly sixty lines, Tier 0 (unauthorable by Janus), with its own test file, and then never touched again. Its whole job is: verify the dist anchor, read the reload intent, count attempts, import the dist, and catch immediate boot death. Dist swaps never touch the plist again.

Two plist fixes land in this stage because the shim makes them load-bearing:
- `ThrottleInterval 10` and a capped error log. Bare `KeepAlive` on a dist that boots and dies is a respawn every ten seconds forever, appending to an unbounded `data/control/panel.daemon.err.log`.
- de-nvm the node path. `ProgramArguments[0]` is currently `/Users/lucasstamm/.nvm/versions/node/v22.22.0/bin/node`. If that version is ever removed, launchd cannot start anything, shim included, and no rollback logic ever runs. Point it at a stable `~/.janus/bin/node` symlink Lucas controls, and verify at install.

**The sequence:**

1. Build `dist.next` from merged main. Failure here is anomalous (verification already built this code), so: `git revert -m 1 <mergeSha>`, ledger, red card. The live daemon never stopped.
2. **Pre-swap probe.** Boot `dist.next` on port 7778, poll `/api/health` (new: returns `{ ok, gitSha, distHash }`) and `GET /` for a 200 containing the engine-owned truth-strip marker, which catches "process healthy, page blank". Kill it. Boot crashes never touch the live daemon. This is the same probe process that already served Lucas's Try It review, so it has effectively been running the whole time.
3. **Write the intent to the vault:** `~/.janus/control/reload.intent.json` = `{ mergeSha, prevDistHash, attempt: 0 }`. In the vault so the candidate code cannot erase the evidence that it is on probation.
4. **Snapshot and swap.** The previous dist is content-addressed into `~/.janus/control/dists/<hash>/`, and last-good is an HMAC'd pointer in the vault. Not a git tag and not `dist.prev` in the repo, both of which merged code (running as the daemon) could simply delete, taking the escape hatch with it.
5. `process.exit(0)`. KeepAlive relaunches. The shim boots the new dist on probation.
6. The new process must self-confirm within 30s: serve, `verifyLedger` (`control/ledger.ts:68-77`), anchor matches. On success it clears the intent, ledgers `engine-reloaded`, and advances the vault's last-good pointer.
7. **Rollback, and this is the rule that makes it safe: boot-time rollback touches git, never.** If the shim wakes and finds `attempt >= 1` still set, it restores the last-good dist from the vault snapshot, clears the intent, and boots. Deterministic, no network, no repo mutation, no dirty-tree failure mode. It then shows a red card: "I reverted my own change and I am back on the last version that worked. The commit is still on the branch. Tap to revert it properly." Running `git revert` from a crash-recovery boot under launchd's minimal environment on a possibly-dirty repo is the single worst place to mutate a repo, so we do not.

**What Lucas wakes up to, worst case:** Janus alive on last-good code with a red card explaining what he broke and offering the git revert. Not a dead assistant. Two escape hatches remain for the genuinely pathological case (a broken shim): a Ring0 "Revert last self-change" button on the truth strip, and `janus rollback` in the CLI. The shim is sixty lines, Tier 0, dependency-free, and only ever changes with a Touch ID signature, which is the entire reason that case is acceptable.

Panel JS shows "Janus is restarting after a self-update" on SSE disconnect with retry backoff, so a reload never reads as a death.

---

## 6. AUTO-MERGE VERSUS SIGN

**Recommendation: no engine change auto-merges. Not now, not in the gated class, not behind a flag. Every engine change gets a tap.**

The argument is short. The panel is the approval channel, and an engine change can brick the panel. Anything that can take down the review surface must pass through the reviewer. And the friction Lucas actually hates is "open a separate terminal and code it," not "tap approve on a diff that was written, tested, and demonstrated working." The tap costs five seconds and is the entire product. Removing it buys nearly nothing and sells the one property that makes self-modification governable. Tests also cannot prove UI correctness; a green suite is not covered behavior, and the human eye on a live preview is the only judge that catches "technically passes, visually wrong."

Do not ship an `engine-automerge` flag, not even defaulted off. v1.0 proposed one and it is a liability with no current benefit. Add it when there is ledger data to justify it, and never for Tier 1.

**Anti-fatigue rule, and it is a hard cap in code, not a prompt:**
- **1 open engine proposal at a time.** Not two. A second friction waits in the store.
- **Roughly 2 merged engine changes per week** as the design target. Above that, the tap becomes noise and Lucas starts approving on autopilot, which is the exact rubber-stamp failure the conscience work was written to prevent.
- **The review is behavioral first.** Try It, then diff. If a change cannot be demonstrated in a preview, it needs a much harder look, and that itself is a useful signal.
- **Proactive stays off until 5 reactive fixes have merged with zero rollbacks.**
- Never run a self-repair while an interactive panel chat is open. It saturates the machine Lucas is working on.

---

## 7. THE PROACTIVE PATH

Wired into S6's `observe` job and the anticipation engine.

**Signals:** panel chat threads (`data/chat/threads/*.jsonl`) for repeated complaints; panel event telemetry for behavioral fingerprints (refresh followed by retyping within ten seconds is literally the chat-persistence bug's signature); `panel.daemon.err.log` for recurring stacks; denied or errored tool runs from the `canUseTool` stream.

**Friction store:** `data/observe/frictions.ndjson`, entries `{ fingerprint, kind, evidence[], firstSeen, lastSeen, count, status }`. Extraction is deterministic where it can be (identical stack hash, identical event sequence). The LLM is used only to cluster complaint semantics, which is a judgment task, never to hash a stack trace, which is not.

**Thresholds before a single authoring token is spent:**
- Lucas complains explicitly in the panel: threshold 1. A direct complaint is a mandate.
- Inferred friction: at least 3 occurrences across at least 2 separate days. One bad refresh is noise. The third across days is a defect.
- Budget: only when the daily reserve (real cost, from S2) is under half consumed. Reactive always outranks proactive.

**Silence discipline, enforced in code:**
- At most one proactive authoring run per day.
- At most one open proposal, total, reactive or proactive. At the cap, frictions accumulate silently.
- A dismissed fingerprint is muted for 30 days and never re-proposed on the same evidence. Dismissal routes through `recordManualOutcome` (`panel/actions.ts:158-163`) so the user model learns what Lucas considers not worth fixing.
- A quiet tray on a quiet day is a passing test.

**Card copy:** "I noticed you hit this 4 times this week: the chat clears when you refresh. I wrote a fix and tested it. Try it."

---

## 8. WHY THIS BEATS CLAUDE CODE ON THE REPO

Honestly: for *authoring the fix*, it does not. Claude Code is faster, has better hands, better context, no gate, no worktree, no rebuild dance, and Lucas already has it open. Anyone who tells you Janus writes the fix better is selling something. The first self-fix will take eleven minutes and Lucas could have done it in three.

What the loop actually buys, precisely three things:

1. **The trigger moves to the moment of friction.** The value is not better code, it is that the fix starts inside the surface where the annoyance happened, with zero context switch. That is Lucas's brief, verbatim, and it is real.
2. **Proactivity, which Claude Code structurally cannot have.** Claude Code will never notice that Lucas retyped a chat message after refreshing, four times this week. That signal exists only inside Janus.
3. **Provenance.** Every self-change is ledgered, hash-anchored, auditor-reviewed, signed with a fingerprint, and reversible. Claude Code merges into `feat/janus-alive` with no record beyond git. For a system that holds a killswitch and credentials, that ledger is the difference between "Janus changed himself" being an auditable fact and being a vibe.

If the proactive path never lands, this is a slower, more expensive Claude Code and it should not be built. Build it for #2 and #3, or do not build it.

---

## 9. BUILD-ORDER SLOT AND THE FIRST DRILL

**Slot: S5.5, after S4.** Hard preconditions, all four blocking:
- **S3 vault.** Verification executes attacker-authorable code; the control plane must be out of reach and the sandbox profile must be enforceable before that happens. Same relationship S3 has to S4.
- **S4 hands** (AgentPort, OS sandbox, `canUseTool`).
- **S0 ratchet repair.** Do not bolt a second promotion flow onto sign-off machinery that is still banking eroded baselines.
- **S2 real cost capture.** A budget denominated in `chars/4` cannot govern a loop whose entire cost is agent sessions.

**Name a new fact honestly:** `applySkill` (`skills/promote.ts:121`) and `applyPanelLayout` both hard-block anything that is not `auto-merge-eligible`, and `proposeSkill` deletes the worktree for non-eligible proposals. So today there is **no path by which Lucas can approve a must-propose change.** The approve button only rubber-stamps what the gate already cleared. Engine changes are must-propose by construction, so this stage introduces the **first human-override merge path in Janus's history**. That is new, high-risk surface. It is not "extending an existing skeleton" and v1.0 was wrong to say so.

**Smallest first version. Ship this and nothing else.**

*"Janus fixes one gated-class panel bug, reactively, with a Try-It review, and can un-brick himself."*

1. `selfrepair/classify.ts` plus the build-time closure generator and `protected.lock.json`. Pure function, table-driven tests, including nesting, backslashes, mixed diffs, the lockfile-lists-itself case, symlinks, mode flips, and every Tier-0 path. **1 to 2 hours.**
2. Preflight gate: clean tree, integration branch, dist-HEAD sync, killswitch, budget, one-open-proposal. Refuse loudly. **1 hour.**
3. The sandbox profile plus `selfrepair/verify.ts`: pinned read-only toolchain, main-owned configs, no-network, `core.hooksPath=/dev/null`, baseline-diff semantics, one retry, red-proof against pristine HEAD, tamper guard. Fixture repo with a planted bug. This is the security spine; give it the most tests. **4 to 5 hours.**
4. `selfrepair/propose.ts`: AgentPort authoring prompt, `EngineProposal`, HMAC'd persistence, ledger, auditor with CONCERN-as-reject. **2 to 3 hours.**
5. `selfrepair/apply.ts`: diff-hash pinning, re-verify from main, merge. CLI sign-off first (`janus engine approve <id>`), panel later. **2 hours.**
6. `boot/shim.mjs`, `reload.ts`, `/api/health`, vault dist snapshots, dist-only rollback, `ThrottleInterval`, de-nvm'd node. Simulate: tsc failure, probe failure, probation death, double death, shim idempotency. **3 to 4 hours.**
7. **The drill.** The killswitch-button defect (`panel/render-live.ts:141`) or chat-disappears. Lucas complains in the panel, never opens a terminal, taps Try It, sees the bug gone, taps approve, Janus rebuilds and reloads and survives. Then a deliberately boot-breaking merge in a harness, and watch it revert itself unaided. **1 to 2 hours.**
8. Panel Try-It card, collapsed diff, class chips. **3 to 4 hours.**
9. Proactive path, with or after S6. **4 hours.**

Reactive MVP (1 through 7): roughly one focused AI day. Panel UX: half a day. Proactive: half a day on top of S6.

**Explicitly NOT in v1:** Tier-1 authoring at all (if a proposal would touch the closure, v1 refuses to even build it, until the loop has a track record), the proactive path, any auto-merge flag, and the `promotion-flow.ts` refactor of the two working promote paths. Do not refactor the only two loops that currently work while adding a third.

**Master-order DONE line for S5.5:** Lucas complains about a real panel bug in the panel itself, never opens a terminal, watches Janus write and test a fix, taps Try It and sees the bug gone, taps approve, and Janus rebuilds and reloads and survives. A deliberately broken merge reverts itself without help.

---

## 10. RESIDUAL RISKS

| Risk | Status after this spec |
|---|---|
| Verification-time RCE | Structural: sandbox profile, read-only toolchain, main-owned configs, no hooks. **The single hard precondition.** If the profile is not enforced, do not run the loop. |
| Governance bypass via an unlisted caller | Structural: closure lockfile. Also kills slow-boil for free. |
| Build-chain / lockfile supply chain | Structural: Tier 0, unauthorable. Terminal-only. |
| Janus self-approves via the loopback token | Structural: Touch ID user-presence signature on Tier 1. Gated-class approvals remain token-gated, which means a fully compromised daemon could in principle approve a gated change. Accepted, because a compromised daemon is already game over and Tier 1 is where the ratchet lives. |
| `dist` unsigned | Structural: anchor verified by the shim over the dist bytes before import, HMAC in the vault. The shim itself is protected only by the sandbox, which is why the sandbox is precondition zero. |
| Flaky suite false-rejects | Fixed: baseline-diff plus one retry. Watch it; if the flake rate rises, the loop degrades to noise. |
| Auditor CONCERN was a no-op | Fixed: CONCERN rejects in the engine flow. |
| Rollback is liveness, not honesty | Accepted and named. A malicious merged change serves a healthy 200 and does its work. **Rollback is a safety control, never a security control.** Do not let anyone lean on it as one. |
| Approval fatigue | Mitigated by Try-It review plus a one-open-proposal cap. This is the failure mode that actually happens. |

**The one thing Lucas watches: how he approves.** Not the ledger, not the test counts. If he ever finds himself tapping approve without clicking Try It, the governance has already failed and no amount of red banner will save it. The moment approval becomes a reflex, turn the loop off and go back to the terminal. That is the canary, and it is the only one that matters.