#!/usr/bin/env bash
# usage: record-verdict.sh <owner/repo> <pr> <build-url> <flaky|real> [reason...]
#        record-verdict.sh prune
# Records the steward's verdict on a failing build for status.sh, and drops entries over 24h old.
set -u

file="${PR_STEWARD_VERDICTS:-${CLAUDE_PLUGIN_DATA:+$CLAUDE_PLUGIN_DATA/ci-verdicts.tsv}}"
if [ -z "$file" ]; then
  echo "no data directory: set CLAUDE_PLUGIN_DATA or PR_STEWARD_VERDICTS" >&2
  exit 1
fi
now=$(date +%s)

prune() {
  [ -r "$file" ] || return 0
  local tmp
  tmp=$(mktemp "$file.XXXXXX") || return 0
  awk -F'\t' -v now="$now" 'now - $4 < 86400' "$file" >"$tmp" && mv "$tmp" "$file"
}

if [ "${1:-}" = prune ]; then
  prune
  exit 0
fi

if [ $# -lt 4 ]; then
  echo "usage: record-verdict.sh <owner/repo> <pr> <build-url> <flaky|real> [reason...]" >&2
  exit 1
fi
repo=$1 pr=$2 url=$3 verdict=$4
shift 4
case "$verdict" in
  flaky | real) ;;
  *) echo "verdict must be flaky or real" >&2; exit 1 ;;
esac

reason="$*"
reason=${reason//$'\t'/ }
reason=${reason//$'\n'/ }

# status.sh matches on this text, so take it from the same source.
desc=$(gh pr checks "$pr" -R "$repo" --json link,description 2>/dev/null |
  jq -r --arg u "$url" '[.[] | select(.link == $u) | .description][0] // empty' 2>/dev/null)
if [ -z "$desc" ]; then
  echo "no check on $repo#$pr links to $url" >&2
  exit 1
fi

mkdir -p "$(dirname "$file")"
printf '%s\t%s\t%s\t%s\t%s\n' "$url" "$verdict" "$desc" "$now" "$reason" >>"$file"
prune
