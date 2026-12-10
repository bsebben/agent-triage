#!/bin/bash
# Turn on background auto-update for the agent-triage plugin marketplace: Claude Code
# caches an installed plugin at its install commit, so its skills go stale without it.
# Writes the same settings.json field the /plugin Marketplaces toggle does.

set -e

NAME="agent-triage"
SETTINGS="${HOME}/.claude/settings.json"
KNOWN="${HOME}/.claude/plugins/known_marketplaces.json"

# --check: exit 0 if on, 1 otherwise, with no side effects (the Integrations UI polls it).
if [[ "$1" == "--check" ]]; then
  command -v jq >/dev/null 2>&1 || exit 1
  jq -e --arg name "$NAME" '.extraKnownMarketplaces[$name].autoUpdate == true' \
    "$SETTINGS" >/dev/null 2>&1
  exit $?
fi

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is required to enable this (safely edits ~/.claude/settings.json)." >&2
  echo "Install it (e.g. \`brew install jq\`) and re-run this script." >&2
  exit 1
fi

if [[ ! -f "$SETTINGS" ]]; then
  mkdir -p "$(dirname "$SETTINGS")"
  echo '{}' > "$SETTINGS"
fi

if jq -e --arg name "$NAME" '.extraKnownMarketplaces[$name].autoUpdate == true' \
    "$SETTINGS" >/dev/null 2>&1; then
  echo "Auto-update already on for the $NAME marketplace in $SETTINGS"
  exit 0
fi

# Copy the source from Claude Code's own record rather than guessing one.
SOURCE="null"
if ! jq -e --arg name "$NAME" '.extraKnownMarketplaces[$name].source' "$SETTINGS" >/dev/null 2>&1; then
  if [[ -f "$KNOWN" ]]; then
    SOURCE="$(jq -c --arg name "$NAME" '.[$name].source // null' "$KNOWN")"
  fi
  if [[ "$SOURCE" == "null" ]]; then
    echo "The $NAME marketplace isn't added yet. Run this first, then re-run:" >&2
    echo "  claude plugin marketplace add bsebben/agent-triage" >&2
    exit 1
  fi
fi

cp "$SETTINGS" "$SETTINGS.bak-$(date +%Y%m%d%H%M%S)"

TMP="$(mktemp "$SETTINGS.XXXXXX")"
jq --arg name "$NAME" --argjson source "$SOURCE" '
  .extraKnownMarketplaces //= {} |
  .extraKnownMarketplaces[$name] //= {} |
  (if $source != null then .extraKnownMarketplaces[$name].source = $source else . end) |
  .extraKnownMarketplaces[$name].autoUpdate = true
' "$SETTINGS" > "$TMP" && mv "$TMP" "$SETTINGS"

echo "Turned on auto-update for the $NAME marketplace in $SETTINGS"
echo "(backup saved alongside it as $(basename "$SETTINGS").bak-*)"
echo "Remove with: bin/uninstall-plugin-autoupdate.sh"
