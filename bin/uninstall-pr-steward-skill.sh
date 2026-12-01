#!/bin/bash
# Removes only the symlink; the user-owned skills/pr-steward/gates.txt is left alone.

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
SKILL_SRC="$(cd "$SCRIPT_DIR/../skills/pr-steward" && pwd -P)"
TARGET="${HOME}/.claude/skills/pr-steward"

if [[ -L "$TARGET" && "$(readlink "$TARGET")" == "$SKILL_SRC" ]]; then
  rm "$TARGET"
  echo "Removed $TARGET (your gates.txt in $SKILL_SRC is untouched)"
else
  echo "pr-steward is not installed from this checkout — nothing to remove"
fi
