# 🧠 Janus

**Your own AI. On your machine. Under your rules.**

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![tests](https://img.shields.io/badge/tests-659%20passing-brightgreen.svg)
![node](https://img.shields.io/badge/node-22.5%2B-339933.svg?logo=node.js&logoColor=white)
![platform](https://img.shields.io/badge/platform-macOS-000000.svg?logo=apple&logoColor=white)
![status](https://img.shields.io/badge/status-alpha-orange.svg)

Janus is a local-first, Claude-powered personal AI operating system. It is not a chatbot, and it is not another agent wrapper around a model. The language model is a swappable part; what Janus **is** is the governed system around it. It runs your work life and your personal life as two worlds that never bleed into each other, keeps a self-correcting model of you and prepares what you will need before you ask, remembers you in plain files you own, uses your real tools to actually get things done, and grows new abilities for itself behind a gate it is physically unable to bypass. Every autonomous move it makes is written to a tamper-evident ledger that you control.

Most AI assistants ask you to trust them. Janus is built so you do not have to. 🔒

It is named for the two-faced Roman god of thresholds. The two faces are your `business` and `personal` realms, walled apart. The threshold is the gateway that every single action has to pass through.

> **🚧 Status: alpha, in its soak period toward a v1.0 "birth."** The engine is solid, tested (650+ passing tests), and safe by construction; the full capability set is built and verified, and Janus is now in the clean daily-driver soak that is the last gate before birth. Run it on your own machine, read the constitution it ships with, and raise the autonomy dial only as your trust grows.

## ⚡ Quick start

```bash
curl -fsSL https://raw.githubusercontent.com/StammDXB/janus/main/install.sh | bash
```

That one line checks your prerequisites, clones Janus, builds it, and installs a real `janus` command on your PATH. Then:

```bash
janus onboard        # set up your profile, goals, and integrations (constitution first)
janus chat           # talk to him in your terminal
janus panel serve    # open his live control panel (local only, token protected)
```

Prefer to read before you run? Download the script first, look it over, then run it:

```bash
curl -fsSL https://raw.githubusercontent.com/StammDXB/janus/main/install.sh -o install.sh
less install.sh && bash install.sh
```

**Installing with an AI agent?** 🤖 Hand it this repo and point it at [AGENTS.md](AGENTS.md). It has the exact non-interactive steps an agent should run, and it tells the agent to leave `janus onboard` to you (your profile should be yours, not the agent's).

## 🛡️ Why Janus is different

A raw chat model is stateless: no wall between your work and personal lives, no memory you own, no record of what it did, no off switch you hold. Other local-first agents (Hermes, OpenClaw, and the rest) share the good instincts, your files as the source of truth and skills as plain Markdown, but none of them ship Janus's **safety envelope** or its **self-correcting model of you**. That is the real difference, and it is load-bearing structure, not a feature list.

| What | How it is guaranteed |
|---|---|
| 🧭 **A self-correcting model of you, that can never regress** | Janus keeps a scored model of your patterns, standards, and open work; anticipates your next needs and prepares them to a review tray before you ask; and learns the nuance of your corrections (voice, tone, the specific change) from your feedback. A never-downgrade gate forbids his understanding of you from ever scoring below its own baseline. |
| 🧱 **A hard wall between your two lives** | `business` and `personal` are separate worlds, enforced at the memory layer, the file layer, and every write path, with tests that fail the moment it ever leaks. |
| 📜 **A constitution it cannot rewrite** | The constitution files are not a self-editable class, so the gate rejects any self-change that touches them. Janus may propose amendments. Only you ratify them. |
| 🔁 **It builds itself, never behind your back** | Every durable change must pass a regression test it can never score below, ship its own new test so coverage cannot quietly rot, clear an independent auditor the reasoning side cannot influence, and earn your sign-off. |
| ⏸️ **One switch, and it stops** | Every model call flows through a single chokepoint: a killswitch you hold, then a spend cap that fails safe, then a hash-chained ledger. Hit pause and the next turn aborts cleanly. |
| 🔑 **Your secrets stay yours** | Credentials live only in the macOS Keychain, referenced by name. They never touch a file or a memory record. A gate refuses to write anything that even looks like a secret. |

Your files are the source of truth. The search index is derived from them. Delete it and rebuild it from your Markdown at any time.

## 🧰 What Janus can do

- 💬 **Talk to you, and act for you.** Chat with Janus in your terminal or in a local panel. In the same conversation he can pull from your memory, run your skills, and read or create Apple Reminders and Calendar events, all of it governed and logged.
- 🧭 **Anticipate your next move.** Janus keeps a self-correcting model of you, predicts what you will need next, and prepares the actual deliverable to a review tray before you ask. Thumbs up or down (with a reason) and he learns the why: your voice, tone, and standards. A never-downgrade gate keeps his read on you from ever drifting backwards.
- 🧠 **Remember you for real.** Tiered, per-realm memory in plain Markdown, with reflection that distils the noise into durable knowledge over time.
- 🎯 **Know what you are working toward.** Capture your goals across five life domains (economical, emotional, professional, personal projects, social). Janus keeps them in view.
- 🏠 **Run his own house.** A live, local-only control panel that is his flight deck: a cockpit (killswitch, budget, never-downgrade coverage, proposal inbox, autonomy ledger), a chat pane, and a flight-deck tray showing what he has prepared and what he is anticipating (with thumbs up or down per item), all surfaced under a high bar for interrupting you.
- 🚀 **Onboard you in minutes.** A guided, multiple-choice setup wizard that captures your profile, your goals, and your integrations, constitution-first.

## 🚀 How to start

**You will need:**

- 🍎 **macOS.** Janus uses the Keychain for secrets and launchd for scheduled work.
- 🟢 **Node.js 22.5 or newer.** Janus uses the built-in `node:sqlite` module.
- 🤖 **The Claude Code CLI, installed and signed in** (`claude --version` should print a version). Janus thinks with Claude through your existing subscription.
- 🌿 **git 2.17 or newer.**

**1. Install.** The one-liner does everything (clone, build, and install the `janus` command):

```bash
curl -fsSL https://raw.githubusercontent.com/StammDXB/janus/main/install.sh | bash
```

By default it installs into `~/janus` and puts the `janus` launcher in `~/.local/bin`. Override the location with `JANUS_HOME=/your/path`. If `~/.local/bin` is not on your PATH yet, the installer prints the exact line to add.

**From source instead?** Clone it and run the same script locally:

```bash
git clone https://github.com/StammDXB/janus.git
cd janus
./install.sh
```

This installs Janus into the clone you just made, not the default `~/janus`.

**2. Set it up.** Let the wizard onboard you.

```bash
janus onboard
```

The wizard walks you through your profile, your goals by domain, and optional integrations, across both realms, constitution-first. (Pass `--realm business` or `--realm personal` to set up just one.)

**3. Open his home.** Start the live control panel. It is local only and token-protected.

```bash
janus panel serve
```

Open the `http://127.0.0.1:7777/?token=...` URL it prints. You get a live cockpit and a chat pane, side by side.

**4. Or just talk to him in the terminal.**

```bash
janus chat
```

Ask him "what can you do?", tell him to remember something and recall it later, or ask him to set a reminder.

**Reset to a clean slate at any time:**

```bash
cd ~/janus && rm -rf data && janus init
```

**Uninstall** (removes the `janus` command; never touches your data):

```bash
~/janus/uninstall.sh
```

## 📟 Command reference

**Core**
- `janus init`: seed a zero-state `data/` tree (constitution, realm folders, control plane). Re-runnable.
- `janus boot`: load the constitution and print identity and realm health.
- `janus run "<task>" --realm <business|personal>`: run one task in a realm, with the wall enforced.
- `janus chat [--realm <business|personal>]`: interactive REPL. In-session slash commands: `/realm`, `/remember`, `/reflect`, `/reindex`, `/capabilities`, `/brief`, `/feedback up|down [why]`, `/help`, `/exit`. In chat, Janus can use his tools (skills, Apple reminders and calendar, memory recall, goals) through a governed, kernel-controlled tool loop, surfaces a brief of what he has anticipated, and learns from your `/feedback`.

**Memory**
- `janus remember "<text>" --realm <r> [--type episodic|semantic|procedural]`: store a memory (importance-gated, secret-rejected).
- `janus recall "<query>" --realm <r>`: retrieve, scoped to the realm.
- `janus reflect --realm <r>`: distil episodic memories into durable semantic ones, and prune decayed ones.
- `janus reindex`: rebuild the search index from files.
- `janus supersede <id> "<corrected text>" --realm <r>`: replace a memory with a correction (gated, rebuilds the index).
- `janus forget <id> --realm <r>`: retire a memory (gated; an isolated auditor pre-checks it, and safety-tagged records are refused).

**Goals**
- `janus goals add --realm <r> --domain <economical|emotional|professional|personal-projects|social> "<statement>"`: add a goal in a domain.
- `janus goals list --realm <r>`: list goals for a realm, grouped by domain.

**Anticipation (the self-correcting model of you)**
- `janus anticipate --realm business`: run the loop once: update the model of you, predict your next needs, and prepare the top one to the outbox tray (business realm; personal is cloud-walled).
- `janus predict --realm business`: show the ranked needs Janus anticipates, without preparing anything.
- `janus user-model show --realm <r>`: print Janus's current scored model of you (patterns, standards, in-flight, predictions).
- `janus brief --realm <r>`: the answer-first brief: your readiness, the prepared tray, and what he is anticipating.
- `janus outcome --realm <r> [--prediction <id> --verdict <accepted|edited|ignored>] [--missed]`: close the loop by telling him whether a prepared thing was what you needed (this is also recorded automatically when you approve a prepared outbox draft, and via `/feedback` in chat or the panel).
- `janus readiness --realm <r>`: the rolling readiness rate and its week-over-week trend (the never-downgrade gate grades this).

**Self-building skills**
- `janus skill new|list|search|show`: author and browse skills (ephemeral scratch vs durable).
- `janus skill propose <slug>` and `janus skill apply <id>`: run a durable skill through the gate (worktree, then eval plus coverage plus isolated auditor, then your sign-off, then git lineage). Propose-only by default.

**Integrations**
- `janus integration list --realm <r>`: list integrations and their status.
- `janus integration show <name> --realm <r>`: show integration metadata.
- `janus integration install <name> --realm <r> [--scopes <s>] [--dial <A0-A5>]`: install a vetted Apple integration (gated: auditor scan plus hash pin). Supported: `apple-reminders`, `apple-calendar`.
- `janus integration activate <name> --realm <r>`: activate an installed integration (re-verifies the hash).
- `janus integration revoke <name> --realm <r>`: revoke an integration (fail-safe).

**Schedule**
- `janus schedule register <id> --realm <r> [--hour <0-23>] [--minute <0-59>]`: register a nightly reflect and reindex job (defaults to 03:00).
- `janus schedule list`: list scheduled jobs.
- `janus schedule show <id>`: show a scheduled job.
- `janus schedule run <id>`: run a scheduled job immediately (this is the launchd entry point).
- `janus schedule install <id>`: load the job into launchd (writes a `~/Library/LaunchAgents` plist).
- `janus schedule uninstall <id>`: unload from launchd and remove the plist.
- `janus schedule delete <id>`: delete the job file (uninstall from launchd first).

**Onboarding**
- `janus onboard [--realm <r>]`: a constitution-first interactive wizard (multiple-choice profile, goals by domain, offered integration setup) that writes your profile, persona, and autonomy dial. Omit `--realm` to run both realms in sequence.

**Outbox (draft, never send)**
- `janus outbox draft --realm <r> --kind <k> --title "<t>" "<body>"`: Janus drafts a work-product to a review area. It is never sent.
- `janus outbox list|show <id>`: review drafts. `janus outbox approve <id>`: your sign-off (it still does not send; sending is a future gated action).

**Credentials (secret only in the Keychain)**
- `janus cred request <name> --realm <r> --service <s> --account <a> --scope <sc>`: register a credential (metadata only, no secret).
- `JANUS_CRED_SECRET='...' janus cred grant <name> --realm <r>`: store the secret in the macOS Keychain (read from the env var, never from argv, never logged).
- `janus cred show|list`: metadata only, never the secret. `janus cred revoke <name> --realm <r>`: delete from the Keychain (fail-safe).

**Control plane**
- `janus eval [--live] [--update-baseline]`: run the never-downgrade gate (deterministic plus optional live-judge tiers).
- `janus pause "<reason>"` and `janus resume`: the killswitch. The next model turn aborts cleanly, and it is recoverable.
- `janus ledger [--verify] [--tail N]`: the hash-chained autonomy ledger. `--verify` confirms the chain is intact.
- `janus budget --realm <r>`: today's spend against the fail-safe cap.

**Control panel** (local only, no remote exposure)
- `janus panel serve [--port <n>] [--realm <r>]`: start the live panel server (127.0.0.1 only, token-protected; defaults to port 7777, realm business). This is the two-pane home: live cockpit plus chat plus governed operator actions. Ctrl-C to stop.
- `janus panel render [--out <path>]`: render a static snapshot of the cockpit to HTML at `data/control/panel.html`.
- `janus panel propose --layout <file> --realm <r>` and `janus panel apply <id>`: Janus re-decorates his own panel through the gate (propose-only; the safe class is `data/` only, so he can never rewrite the engine-side renderer that judges the edit).

## 🔍 Under the hood

A layered, file-based design with a quarantined model seam.

- **Constitution:** immutable and never self-editable (`data/constitution/`).
- **Foundation and Memory:** tiered per-realm Markdown memory (core, recall, archival), write-gated for secrets, provenance, and importance, with a derived SQLite (FTS5) index.
- **Model seam:** all LLM calls go through one `LLMPort`. Provider SDKs are quarantined in adapters. It is swappable (Claude today; a local model is a config change).
- **Kernel and control plane:** the ledger, killswitch, budget, governed port, promotion gate, context-isolated auditor, single-writer lock, credential lifecycle, and outbox.
- **Skills:** self-authored `SKILL.md` capabilities, promoted only through the gate.
- **Tools and panel:** a governed, kernel-controlled tool loop the model uses in conversation, plus the loopback control panel.

Two concerns are kept strictly apart, and this is what makes Janus shareable:

- **`engine/`** is the TypeScript source, tests, and generic seed templates. It is the only thing meant to ship.
- **`data/`** is your runtime state: your constitution copy, memories, credential metadata, outbox, and ledger. It is gitignored. Your secrets live in the OS Keychain, never here.

## ✅ How we know it is safe

Janus has a written, verifiable definition of "done": seven gates covering capability completeness, a safety envelope proven by live tests, a self-build loop proven in both directions, goal-alignment under adversarial pressure, onboarding and daily use, a drilled rollback, and a clean soak period plus the owner's ratification. Janus is not "born" until every gate produces its named, reproducible evidence. The never-downgrade eval harness and the adversarial promotion gate are the mechanisms that make that certainty mechanical rather than a feeling.

## 🧪 Build and test

For development from a clone (the `janus` command wraps the built CLI; these use the workspace scripts directly):

```bash
npm install
npm run build                         # compile TypeScript
npm test                              # all tests
npm run janus -- eval                 # the deterministic never-downgrade gate
cd engine && npm run test:coverage    # coverage report
```

## 🤝 Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The non-negotiables in `data/constitution/` (and their generic seeds in `engine/seed/`) are the design contract. Changes that weaken the realm wall, the immutable constitution, the never-downgrade gate, or secrets-only-in-the-keychain will not be accepted.

## 📄 License

MIT. See [LICENSE](LICENSE).
