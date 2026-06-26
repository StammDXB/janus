# Janus Chat Agency, Autonomy & Harness Feedback — Design

Date: 2026-06-26
Status: awaiting operator review

## Problem

When the operator talks to Janus in the panel chat, Janus:
- has no idea of its own operational surface (the panel, its controls, the
  self-build flow) or where its files live — so it can't guide or repair itself;
- opens conversations with verbose, essay-like replies;
- emits raw HTML (`<br>`, etc.) that the panel renders as literal text (the chat
  uses `textContent`), wasting tokens and looking broken;
- can act only through a narrow, mostly read-only tool set
  (`memory.recall`, `capabilities.list`, `skill.run`, reminders, calendar, goals).
  Panel controls and self-build are NOT wired into chat.

Separately, Janus's own self-critique (operator asked it what it would change
about its harness) surfaced three real harness gaps: silent tool failures,
no guardrail against surfacing unverified/placeholder data as signal
("Acme renewal" / "Bravura" hallucinations), and the ability to ship an empty
`(no reply)` turn.

## Locked decisions

- **Identity:** replace the current rich `identity.md` with a lean functional
  seed (keep the essential character: direct, anticipatory, candid,
  verify-before-claim; cut the essay).
- **Capability scope:** awareness + guidance AND real action levers in chat.
- **Autonomy:** routine self-repair / self-build runs AUTO (no proposal).
  Gated (one-tap operator sign-off): external-send, data-delete, spend,
  cross-realm/privacy, **and constitution-amend** (operator default; the L0 is
  the brake the whole design rests on and already declares itself
  immutable-except-by-ritual).
- **Sequencing:** phased; each layer verified before the next.

## Phase 1 — Seed + self-awareness + format (build now)

1. **Lean identity seed** (`engine/seed/identity.md`): a functional statement of
   what Janus is, whose it is, its prime directive, the constant character
   traits (two-steps-ahead, direct/low-fluff, candid, verify-before-claim,
   realm wall), and a hard response-style rule. ~Half the length of today's.
   - Note: the seed only affects fresh `janus init`. The behavioral additions
     below live in code (`buildSystemPrompt`) so existing installs get them too.
2. **Operational-surface awareness** — a generated section in
   `buildSystemPrompt` (always present, in sync with the real system) covering:
   - the control panel and its actions (pause/resume/reflect/reindex/approve);
   - the gated self-build flow (author → promote, what's AUTO vs gated);
   - a file map: constitution, foundation (USER/persona), memory store, skills,
     ledger, dial — with paths — so Janus can locate and reason about itself.
3. **Response-style rule** (end of system prompt, recency-weighted):
   plain text only — no HTML, no markdown tags, no `<br>`; lead with the answer;
   short by default; match length to the request.
4. **Panel format fix:** add `white-space: pre-wrap` to `.msg` bubbles so
   plain-text newlines render without any markup.
5. **Harness guardrail — no empty turn:** the chat path never returns an empty
   or whitespace-only reply; reject + retry once, else a clear error string
   (never a silent `(no reply)`).
6. **Harness guardrail — loud tool failures:** confirm tool errors in the loop
   are returned to the model as visible results (audit `tools/loop.ts`); fix any
   silent-swallow path so Janus sees "errored, here's why" and can recover.

Testing: TDD. Unit tests for the new prompt section (asserts panel/self-build/
file-map awareness present), the no-empty-turn guard, and the format rule.
Visual: render the panel and confirm a multi-line plain-text reply renders
cleanly (no literal tags).

## Phase 2 — Real chat levers

New `V1_TOOLS` entries, each operator-reversible and ledgered:
- `panel.pause` / `panel.resume` / `memory.reflect` / `memory.reindex`
  (mirror the panel operator actions).
- `selfbuild.propose` (or `skill.author` + `skill.promote`) so chat-Janus can
  initiate a self-fix itself.
Each respects the autonomy dial (Phase 3). Tests per tool.

## Phase 3 — Autonomy raise

Adjust `dial.json` defaults:
- AUTO: `skill-author-ephemeral`, `skill-promote-durable`, `reflect`,
  `reindex`, `backup`, memory writes.
- GATED (A0): `external-send`, `spend`, `data-delete`, `cross-realm`,
  `constitution-amend`.
Update onboarding copy ("autonomy at safe defaults") to reflect the new posture.
Tests: dial defaults + a gated-action still blocks without sign-off.

## Phase 4 — Fact-gate (anti-hallucination)

Highest-leverage, trickiest. Before Janus may surface a fact as a priority
(anticipation/brief, top-line claims), it must be backed by a real source
(memory id / data row). Unbacked "facts" are demoted or labeled speculative.
Directly targets the "Acme renewal" / "Bravura" failure mode. Design TBD in its
own pass.

## Phase 5 — Sub-agents / workflows (later)

An in-kernel runner so Janus can fan out parallel sub-tasks or run multi-step
plans. Largest piece; separate spec.

## Open question for the operator

- Constitution-amend: keep gated (recommended) or make AUTO? Default = gated.
