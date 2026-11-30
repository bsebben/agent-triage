#!/bin/bash
# Install the bundled pr-steward skill by symlinking it into ~/.claude/skills.
#
# The skill source lives in this checkout (skills/pr-steward), so `git pull` updates it. Off by
# default — opt in by running this, or enable it from the dashboard's Integrations settings.

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SKILL_SRC="$SCRIPT_DIR/../skills/pr-steward"
SKILL_SRC="$(cd "$SKILL_SRC" && pwd)"
SKILLS_DIR="${HOME}/.claude/skills"
TARGET="$SKILLS_DIR/pr-steward"

installed() {
  [[ -L "$TARGET" && "$(readlink "$TARGET")" == "$SKILL_SRC" ]]
}

# --check: exit 0 if already installed, 1 otherwise. No side effects.
if [[ "$1" == "--check" ]]; then
  installed
  exit $?
fi

seed_gates() {
  if [[ ! -e "$SKILL_SRC/gates.txt" ]]; then
    cp "$SKILL_SRC/gates.example.txt" "$SKILL_SRC/gates.txt"
  fi
}

if installed; then
  seed_gates
  echo "Already installed at $TARGET"
  exit 0
fi

if [[ -L "$TARGET" ]]; then
  echo "$TARGET is a symlink to $(readlink "$TARGET"), not this checkout." >&2
  echo "Remove it yourself if you want this checkout's skill instead, then re-run." >&2
  exit 1
fi

mkdir -p "$SKILLS_DIR"

BACKUP=""
if [[ -e "$TARGET" ]]; then
  BACKUP="$TARGET.bak-$(date +%Y%m%d%H%M%S)"
  mv "$TARGET" "$BACKUP"
  if [[ -f "$BACKUP/gates.txt" && ! -e "$SKILL_SRC/gates.txt" ]]; then
    cp "$BACKUP/gates.txt" "$SKILL_SRC/gates.txt"
  fi
fi

seed_gates
ln -s "$SKILL_SRC" "$TARGET"

echo "Installed pr-steward: $TARGET -> $SKILL_SRC"
[[ -n "$BACKUP" ]] && echo "Previous copy backed up to $BACKUP"
echo "Your approval-gate list is $SKILL_SRC/gates.txt (never committed, never overwritten)."
echo "Note: this points at this checkout — if you move or delete it, re-run this script."
echo "Remove with: bin/uninstall-pr-steward-skill.sh"
