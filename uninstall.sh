#!/usr/bin/env bash
#
# Janus uninstaller. Removes the `janus` command from your PATH.
# It does NOT delete your repo or your data, because your data (memories,
# ledger, constitution copy) lives inside the repo and deleting data is a
# deliberate act you should take yourself.
#
set -euo pipefail

BIN_DIR="${HOME}/.local/bin"
LAUNCHER="${BIN_DIR}/janus"

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; X=$'\033[0m'; else B=""; G=""; Y=""; X=""; fi

SELF="${BASH_SOURCE[0]:-}"
INSTALL_DIR=""
if [ -n "$SELF" ] && [ -f "$SELF" ]; then INSTALL_DIR="$(cd "$(dirname "$SELF")" && pwd)"; fi

printf '\n%s\n\n' "${B}Janus uninstaller${X}"

if [ -e "$LAUNCHER" ]; then
  rm -f "$LAUNCHER"
  printf '%s\n' "  ${G}removed${X} ${LAUNCHER}"
else
  printf '%s\n' "  ${Y}not found${X} ${LAUNCHER} (nothing to remove)"
fi

printf '\n%s\n' "The ${B}janus${X} command is gone. Your repo and data are untouched."
if [ -n "$INSTALL_DIR" ]; then
  printf '%s\n'   "To remove everything (this ${Y}deletes your data${X}: memories, ledger, constitution copy), run:"
  printf '%s\n\n' "  rm -rf \"${INSTALL_DIR}\""
fi
