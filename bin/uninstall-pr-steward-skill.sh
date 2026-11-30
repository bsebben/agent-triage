#!/bin/bash
# Remove the pr-steward symlink from ~/.claude/skills. Leaves skills/pr-steward/gates.txt alone.

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
SKILL_SRC="$(cd "$SCRIPT_DIR/../skills/pr-steward" && pwd)"
TARGET="${HOME}/.claude/skills/pr-steward"

if [[ -L "$TARGET" && "$(readlink "$TARGET")" == "$SKILL_SRC" ]]; then
  rm "$TARGET"
  echo "Removed $TARGET (your gates.txt in $SKILL_SRC is untouched)"
else
  echo "pr-steward is not installed from this checkout — nothing to remove"
fi
