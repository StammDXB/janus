# AGENTS.md

Instructions for an AI agent (Claude Code, Cursor, etc.) that a user has asked to install or operate Janus. If you are that agent, follow this file.

Janus is a local-first, Claude-powered personal AI operating system. It is a **cloned git repository, not an npm package**: it builds new abilities for itself using git worktrees on its own repo, so it must live as a clone, never inside `node_modules`.

## Prerequisites (check first, do not assume)

- **macOS** (it uses the Keychain for secrets and launchd for scheduled work).
- **Node.js >= 22.5** (`node -v`). It relies on the built-in `node:sqlite`.
- **git >= 2.17** (`git --version`).
- **The Claude Code CLI, installed and signed in** (`claude --version`). Janus thinks with Claude through the user's existing subscription. If it is missing, tell the user to install and sign in; do not try to provision a key.

## Install (fully non-interactive, safe to run for the user)

```bash
curl -fsSL https://raw.githubusercontent.com/StammDXB/janus/main/install.sh | bash
```

That script is non-interactive: it checks the prerequisites, clones into `~/janus` (override with `JANUS_HOME=/path`), runs `npm install && npm run build`, seeds a clean data tree, and installs a real `janus` command into `~/.local/bin`. It prompts for nothing. If you prefer explicit steps, do the same by hand:

```bash
git clone https://github.com/StammDXB/janus.git ~/janus
cd ~/janus
./install.sh
```

After installing, make sure `~/.local/bin` is on the user's `PATH` (the installer prints the exact line to add if it is not).

## Verify the install (do this, then report the result)

```bash
janus boot          # prints the Janus identity and the data path
cd ~/janus && npm test   # expect: all tests passing
janus eval          # the never-downgrade gate; expect VERDICT: PASS
```

## Hand onboarding back to the human (important)

**Do not run `janus onboard` for the user, and do not answer its questions on their behalf.** Onboarding is interactive and constitution-first: it captures the user's own role, goals, communication style, and integrations, and the provenance of that profile must be the user's, not yours. It is also the moment Janus earns the user's trust.

After you have installed and verified, tell the user:

> Janus is installed and verified. Run `janus onboard` yourself to set up your profile (about two minutes). Then `janus chat` to talk to it, or `janus panel serve` for the control panel.

## What you may and may not do

- **May:** install, build, run `npm test` / `janus boot` / `janus eval`, read `README.md`, and report status.
- **Must not:** commit or push anything; write into `data/` (it is the user's private, gitignored runtime state, and secrets live only in the macOS Keychain); edit `data/constitution/` (it is immutable by design); raise the autonomy dial.

## Uninstall

```bash
janus uninstall          # prints the exact removal steps for this install
~/janus/uninstall.sh      # removes the `janus` command; the user's data is kept
rm -rf ~/janus            # removes everything, including data (memories, ledger, constitution)
```

Never delete the user's data without their explicit instruction.

## More

`janus --help` lists every command. `README.md` has the full reference and the safety model.
