# Contributing to Janus

Thanks for your interest. Janus is a local-first personal AI OS with a deliberately strict safety envelope. The envelope **is** the project — contributions are welcome, but they are held to it.

## The design contract (non-negotiable)

These come from the constitution Janus ships (`engine/seed/*.md`, copied to `data/constitution/` on `init`). A change that weakens any of them will not be merged:

1. **The realm wall.** `business` and `personal` are hard-separated. No path may let one realm read or write another's data. `shared` is a memory-storage scope, never an execution realm.
2. **The constitution is immutable by the system.** `data/constitution/` is never self-editable; `engine/` is never self-editable by the agent. Only a human edits these.
3. **Never-downgrade.** Every durable self-built capability must ship a passing eval case with a recorded baseline, and the gate must stay fail-closed (no coverage decay, no path that admits a regressed or untested change).
4. **One model seam.** All LLM calls go through `LLMPort` and the governed port (killswitch → budget → ledger). Provider SDKs stay quarantined in adapters. No bare provider calls.
5. **Secrets only in the OS keychain.** Never in a file, a memory record, a log line, or the ledger payload.
6. **Files are the source of truth.** SQLite/FTS is a derived, rebuildable index — never canonical.

## How to work

- **Test-driven.** Write the failing test first, watch it fail, then make it pass. Run the full suite (`npm test`) before opening a PR — adding an eval case in particular can break count-asserting tests elsewhere.
- **Run the gate.** `npm run janus -- eval` must report `VERDICT: PASS` at 100% coverage.
- **Surgical diffs.** Touch only what your change requires. Match the surrounding style.
- **No new dependencies** without a clear, discussed reason.
- **`new Date()` / `Date.now()` belong only in the CLI.** Kernel/library code takes `now` as an injected ISO string (so logic stays deterministic and testable).
- **Immutability.** New objects; never mutate in place.

## What ships

Only `engine/` (source, tests, generic seeds) is meant to be shared. Your `data/` tree — memories, credentials metadata, outbox, ledger, your constitution copy — is gitignored and stays private. Never commit anything from `data/` except the deliberately-tracked `data/skills/` lineage and `data/control/panel.layout.json` (the declarative cockpit layout, shipped as the default).

## PRs

Keep them focused, with the failing-then-passing test evidence in the description. Explain how your change preserves the six contract points above.
