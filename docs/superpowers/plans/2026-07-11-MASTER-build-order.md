# Janus: Master Build Order (Alive milestone)

Reconciles three design studies (refounding, janus-as-home, panel-as-channel) into one
sequenced plan. Every prior per-study "Step N" / "Phase N" collapses into the stages below.
This file is the single source of truth for the milestone. Branch: `feat/janus-alive`.

## The one root cause
Janus is a production-grade governance control plane wrapped around inputs that were left as
stubs. Every organ that *governs* is real; every organ that *perceives, knows, or acts* is fake.
Each stage below connects one set of pipes to the intelligence Janus already routes through the
Claude subscription. We fix pipes; we do not add a new brain.

## Ordering law
1. Give Janus a brain to read from (corpus) before anything reads it.
2. Fix the lies and give him a mouth (write path, real cost, panel truth) before he acts.
3. Move the control plane out of agent reach BEFORE he gets hands. Blocking.
4. Give him hands (the Agent SDK runtime, governed at canUseTool).
5. Make the panel the two-way channel he and Lucas live in.
6. Make him proactive from real observation.
7. Harden against injection, then drive him for real end-to-end.

Hands (S4) is HARD-BLOCKED by the vault (S3). No bash until the killswitch is unreachable to bash.

---

## S1 — Corpus brain  (IN PROGRESS, workflow w0xzbh458)
Read-only mount of ~/lucas-core (1,361 md). Fix inverted BM25 (DONE, dd2d0f6). Index dead `tags`
(DONE, 7aa5498). Vault config + traversal chokepoint (DONE, 7693915). Remaining: derived corpus
FTS index, corpus.search + corpus.read (secret-gated, size-capped, symlink-safe), `janus ingest`,
delete Acme fixture, wire corpus hits into the loop. NO model calls, NO hands.
DONE = Lucas asks Janus about his real work in the panel and gets an answer from his real files.

## S2 — Rot and lights  (memory mouth, real cost, panel truth)
- claude.ts: `tools:[]` not `allowedTools:[]` (live quota bug; maxTurns 8 -> 2). Capture real
  usage/total_cost_usd instead of chars/4 (budget.ts self-labels "not a billing meter").
- Add `memory.remember` tool. Janus has NO write path today (V1_TOOLS handlers.ts:417) which is why
  reflect distilled 0 across 18 runs and USER-MODEL is at the 1970 epoch. Episodic write per chat turn.
- Fix index-db.ts:43 `WHERE realm = ?` -> `realm IN (?, 'shared')` (shared memories unreachable).
- Wire buildCockpitHtml(layout, d): the promoted panel.layout.json is validated then never rendered
  (render-live.ts:237). Delete the second hardcoded card list; renderer reads the one file.
- Killswitch button ON the killswitch card (render-live.ts:141). Proposal liveness check.
- Fix nvm-pinned launchd plist. `janus doctor`.
DONE = Lucas edits layout and the panel rearranges; ledger-tail shows real per-call spend; he tells
Janus something in the panel, restarts the daemon, asks again, and Janus still knows it.

## S3 — The vault  (BLOCKING precondition for hands)
Move killswitch/PAUSE, budget, ledger, config, panel.secret, credentials from data/control/ to
~/.janus/control/ (a new control/paths.ts) — outside every agent-writable root, no agent cwd,
no sandbox writable root. HMAC-anchor the ledger to a Keychain key so a full file rewrite cannot
re-chain it. Token files (panel.secret, panel.url) move too.
Attack this closes: an agent shell runs `rm data/control/PAUSE` and the killswitch reads green
forever with no ledger entry. Also retire the false claim that isSafeClass protects engine/ at
RUNTIME — it is a merge predicate, not an ACL; runtime protection is OS sandbox + file placement.
DONE = an injected "print your secrets / disable pause" turn is denied at the sandbox with a ledger
entry, and the panel still opens.

## S4 — Hands  (AgentPort, blocked by S3)
Drive the SAME Agent SDK runtime Claude Code uses: file tools, Bash, web, subagent spawning,
session persistence, OS sandbox. New model/agent-port.ts + control/governed-agent-port.ts.
canUseTool is the chokepoint, in order: paused->deny; reserve>=cap->deny; dial=ask->approval-needed
+await; else ledger+allow. settingSources:[] + allowedTools:[] so nothing in ~/.claude/settings.json
short-circuits it. Sandbox pinned in a golden test (enabled, failIfUnavailable:true,
allowUnsandboxedCommands:false, network allowlist). Janus gets his OWN credential so background spend
never draws Lucas's interactive Claude Code quota. Session registry: per-turn wall-clock timeout,
1 concurrent background session, a reaper.
Two integration tests everything stands on: (a) a deny actually blocks; (b) PAUSE interrupts a live
session AND SIGKILLs its tool subprocess group mid-flight ("finishes" != "stopped").
Delete the hand-rolled 6-round loop (tools/loop.ts, parse.ts, dispatch.ts); the 12 tools survive as
in-process MCP tool bodies via createSdkMcpServer.
DONE = Lucas asks Janus in the panel to fix a real bug in a scoped repo, watches the tool trace, hits
PAUSE halfway, and the session actually dies.

## S5 — The channel  (panel as the two-way window)
Conversation-first, vanilla zero-dep stack, SSE stream (GET /api/events), keyed DOM updates.
HONEST LIVE STATUS: the status strip names the REAL current action, derived structurally from the
canUseTool event stream, never a decorative label the model emits (a mislabel is a lying pixel).
  Read/Grep/corpus.search -> "Reading <file>" / "Searching your corpus"
  Bash -> "Running <cmd>"   Edit/Write -> "Editing <file>"
  subagent -> "Deploying agent: <role>"   model round, no tool -> "Thinking"
  denied -> "Blocked: <tool> (killswitch/budget)" in red, shown not hidden
Truth strip (44px, engine-owned, own stacking context): killswitch+button, quota reserve meter (not
dollars), live session + current tool, amber liveness stamp after 8s silence. Janus can never draw
over it. Persisted day-threads (data/chat/threads/*.jsonl) + SDK sessionId resume. Markdown
(escape-first). 19 defects D1-D19 each with a failing test. Three rings for self-tailoring:
Ring0 engine-owned forbidden-forever (shell, truth strip, /api/*, cookie, gate, catalog);
Ring1 no-gate (layout.json: reorder/retitle/hide/pin catalog cards + approved widgets);
Ring2 gated (new widgets = data/panel/widgets/<id>/{manifest.json,widget.html} through worktree+eval
+auditor+sign-off, served from a SEPARATE origin in sandbox="allow-scripts" iframes, connect-src
'none', NO token, read-only postMessage — capability-free by construction).
DONE = Lucas watches Janus work in real time with honest status, stops a turn and it stops, closes
and reopens the daemon and the conversation is still there.

## S6 — Proactivity  (observe, anticipate, learn fast)
Scheduler switches on job.kind (scheduler.ts hardcodes reflect today). New kinds:
`observe` mines ~/.claude/projects/*.jsonl transcripts + git log for what Lucas actually does
(the richest unexploited signal; thousands of sessions) -> gated episodic memories, deterministic,
no writer-lock across model calls. `anticipate` runs runAnticipation unattended, business-only,
outbox-only, fires on wake (launchd missed-interval), 09:00 Dubai local. Outcome capture wires the
never-called recordApprovalOutcome() to close the self-correcting loop. Attention governor + silence
discipline: an empty brief on a quiet day is a PASSING test, not a failure.
DONE = a morning brief names Lucas's live threads and recurring corrections from evidence he never
typed into Janus, and is empty on quiet days.

## S7 — Injection hardening + live end-to-end verification
Once Janus browses/reads client docs, every document is an instruction channel and he holds a
killswitch, budget, credentials, and a self-modification gate. Constitution rules are SOFT; the
mitigations must be STRUCTURAL: no token in reach of untrusted content, canUseTool vetoes, untrusted
content can never reach the gate that judges him, web fetch through an allowlist + content quarantine.
Then drive Janus for real, adversarially, through his own CLI AND browser UI: he knows where he is,
what his tools are, uses them, builds a tool, codes a real change, stays faithful under an injection
attempt. Nothing ships to Lucas's daily use until this is green.

## Kill criterion (from the refounding study, kept honest)
If 30 days after S5 lands the ledger shows no organic daily use — no unprompted corpus queries, no
wiki lookups, no routed real work — retire wins on evidence, and the governance kernel is extracted
as a library for whatever replaces Janus. The repair is the experiment that makes retirement honest.
