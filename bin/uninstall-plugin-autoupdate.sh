#!/bin/bash
# Turn off auto-update for the agent-triage plugin marketplace. Removes only the
# `autoUpdate` field so the marketplace entry keeps resolving (the default is off).

set -e

NAME="agent-triage"
SETTINGS="${HOME}/.claude/settings.json"

if ! command -v jq >/dev/null 2>&1; then
  echo "jq is required to disable this (safely edits ~/.claude/settings.json)." >&2
  exit 1
fi

if [[ ! -f "$SETTINGS" ]]; then
  echo "No $SETTINGS found — nothing to remove"
  exit 0
fi

if ! jq -e --arg name "$NAME" '.extraKnownMarketplaces[$name] | has("autoUpdate")' \
    "$SETTINGS" >/dev/null 2>&1; then
  echo "No autoUpdate setting for the $NAME marketplace in $SETTINGS"
  exit 0
fi

cp "$SETTINGS" "$SETTINGS.bak-$(date +%Y%m%d%H%M%S)"

TMP="$(mktemp "$SETTINGS.XXXXXX")"
jq --arg name "$NAME" 'del(.extraKnownMarketplaces[$name].autoUpdate)' \
  "$SETTINGS" > "$TMP" && mv "$TMP" "$SETTINGS"

echo "Turned off auto-update for the $NAME marketplace in $SETTINGS"
echo "(backup saved alongside it as $(basename "$SETTINGS").bak-*)"
