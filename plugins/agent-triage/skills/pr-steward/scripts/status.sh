#!/usr/bin/env bash
# usage: status.sh <owner/repo> <pr> [deadline-epoch]
# Read-only status block for a PR; prints a GOOD TO GO banner when nothing is left for the steward.
set -u

repo=$1
pr=$2
deadline=${3:-}

here="$(cd "$(dirname "$0")/.." && pwd)"
gates_file="${PR_STEWARD_GATES:-$here/gates.txt}"
policy_file="${PR_STEWARD_POLICY:-${CLAUDE_PLUGIN_DATA:+$CLAUDE_PLUGIN_DATA/repo-policy.json}}"
blocking_re="${PR_STEWARD_BLOCKING_RE:-\\b(blocker|major|critical)\\b}"
minor_re="${PR_STEWARD_MINOR_RE:-\\b(minor|nit|nitpick|suggestion)\\b}"

is_listed_gate() {
  local name=$1 pat
  [ -r "$gates_file" ] || return 1
  while IFS= read -r pat; do
    case "$pat" in '' | '#'*) continue ;; esac
    # shellcheck disable=SC2254
    case "$name" in $pat) return 0 ;; esac
  done <"$gates_file"
  return 1
}

# Echoes true, false or unknown; cached per repo@base for 30 days.
require_up_to_date() {
  local base=$1 behind=$2 key="$repo@$base" cached value checked cutoff strict
  cutoff=$(date -v-30d +%F 2>/dev/null || date -d '30 days ago' +%F)
  if [ -n "$policy_file" ] && [ -r "$policy_file" ]; then
    cached=$(jq -r --arg k "$key" '.[$k] | select(. != null) | "\(.requireUpToDate)|\(.checkedAt)"' "$policy_file" 2>/dev/null)
    value=${cached%%|*}
    checked=${cached##*|}
    if [ -n "$cached" ] && [[ ! "$checked" < "$cutoff" ]]; then
      if ! { [ "$value" = false ] && [ "$behind" = 1 ]; }; then
        case "$value" in true | false) echo "$value"; return ;; *) echo unknown; return ;; esac
      fi
    fi
  fi

  local source=unknown
  value=null
  strict=$(gh api "repos/$repo/rules/branches/$base" 2>/dev/null |
    jq -r 'if type == "array" then any(.[]; .type == "required_status_checks" and .parameters.strict_required_status_checks_policy == true) else "err" end' 2>/dev/null)
  if [ "$strict" = true ]; then
    value=true
    source=ruleset
  else
    strict=$(gh api "repos/$repo/branches/$base/protection" --jq .required_status_checks.strict 2>/dev/null)
    case "$strict" in
      true) value=true; source=protection ;;
      false) value=false; source=protection ;;
    esac
  fi

  if [ -n "$policy_file" ]; then
    local current='{}' tmp
    [ -r "$policy_file" ] && current=$(cat "$policy_file")
    jq -e . >/dev/null 2>&1 <<<"$current" || current='{}'
    tmp=$(mktemp "${policy_file}.XXXXXX" 2>/dev/null) &&
      jq --arg k "$key" --argjson v "$value" --arg s "$source" --arg d "$(date +%F)" \
        '.[$k] = {requireUpToDate: $v, source: $s, checkedAt: $d}' <<<"$current" >"$tmp" &&
      mv "$tmp" "$policy_file"
  fi
  case "$value" in true | false) echo "$value" ;; *) echo unknown ;; esac
}

view=$(gh pr view "$pr" -R "$repo" --json state,isDraft,mergeable,mergeStateStatus,autoMergeRequest,reviewDecision,baseRefName 2>/dev/null) || {
  echo "status unavailable: could not read PR $pr in $repo"
  exit 0
}

state=$(jq -r .state <<<"$view")
if [ "$state" != OPEN ]; then
  echo "PR $pr is $state"
  exit 0
fi

base=$(jq -r .baseRefName <<<"$view")
draft=$(jq -r .isDraft <<<"$view")
mergeable=$(jq -r .mergeable <<<"$view")
merge_state=$(jq -r .mergeStateStatus <<<"$view")
auto=$(jq -r 'if .autoMergeRequest then "on" else "off" end' <<<"$view")
decision=$(jq -r 'if (.reviewDecision // "") == "" then "NONE" else .reviewDecision end' <<<"$view")

behind=0
[ "$merge_state" = BEHIND ] && behind=1
conflict=0
[ "$mergeable" = CONFLICTING ] && conflict=1

required=$(require_up_to_date "$base" "$behind")
needs_update=0
case "$required" in
  true) [ "$behind" = 1 ] && needs_update=1 ;;
  unknown) [ "$behind" = 1 ] && [ "$auto" = on ] && needs_update=1 ;;
esac

# gh exits non-zero while checks fail or are pending, yet still prints the JSON.
checks=$(gh pr checks "$pr" -R "$repo" --json name,bucket 2>/dev/null)
[ -n "$checks" ] || checks='[]'
passing=0 running=0 gates=0
failing_names=()
while IFS=$'\t' read -r name bucket; do
  [ -n "$name" ] || continue
  case "$bucket" in
    pass | skipping) passing=$((passing + 1)) ;;
    pending)
      if is_listed_gate "$name"; then gates=$((gates + 1)); else running=$((running + 1)); fi
      ;;
    fail | cancel)
      if is_listed_gate "$name"; then gates=$((gates + 1)); else failing_names+=("$name"); fi
      ;;
  esac
done < <(jq -r '.[] | [.name, .bucket] | @tsv' <<<"$checks")
failing=${#failing_names[@]}

owner=${repo%%/*}
name=${repo#*/}
threads=$(gh api graphql -f query='
query($o:String!,$n:String!,$p:Int!){repository(owner:$o,name:$n){pullRequest(number:$p){
  reviewThreads(first:100){nodes{isResolved comments(first:1){nodes{body author{login __typename}}}}}}}}' \
  -f o="$owner" -f n="$name" -F p="$pr" 2>/dev/null)
[ -n "$threads" ] || threads='{}'
counts=$(jq -r --arg blocking "$blocking_re" --arg minor "$minor_re" '
  [.data.repository.pullRequest.reviewThreads.nodes[]? | select(.isResolved | not)
   | .comments.nodes[0] as $c
   | {bot: (($c.author.__typename == "Bot") or (($c.author.login // "") | test("\\[bot\\]$|-bot$"; "i"))),
      sev: (if ($c.body // "" | test($blocking; "i")) then "blocking"
            elif ($c.body // "" | test($minor; "i")) then "minor"
            else "unclassified" end)}] as $t
  | [($t | map(select(.bot | not)) | length),
     ($t | map(select(.bot and .sev == "blocking")) | length),
     ($t | map(select(.bot and .sev == "unclassified")) | length),
     ($t | map(select(.bot and .sev == "minor")) | length)] | @tsv' <<<"$threads" 2>/dev/null)
[ -n "$counts" ] || counts=$'0\t0\t0\t0'
IFS=$'\t' read -r human_open bot_blocking bot_unclassified bot_minor <<<"$counts"

todo=()
[ "$conflict" = 1 ] && todo+=("resolve merge conflict")
[ "$needs_update" = 1 ] && todo+=("update branch from base")
[ "$failing" -gt 0 ] && todo+=("fix $failing failing check(s)")
[ "$running" -gt 0 ] && todo+=("wait for $running running check(s)")
[ "$bot_blocking" -gt 0 ] && todo+=("address $bot_blocking Blocker/Major bot thread(s)")
[ "$bot_unclassified" -gt 0 ] && todo+=("classify $bot_unclassified unlabeled bot thread(s)")
[ "$decision" = CHANGES_REQUESTED ] && todo+=("changes requested by a reviewer")

waiting=()
[ "$decision" = REVIEW_REQUIRED ] && waiting+=("approval")
[ "$gates" -gt 0 ] && waiting+=("$gates approval gate(s)")
[ "$draft" = true ] && waiting+=("promote from draft")
[ "$auto" = off ] && waiting+=("enable auto-merge")

case "$required" in
  true) if [ "$behind" = 1 ]; then uptodate="required by repo, branch is BEHIND"; else uptodate="required by repo, branch is current"; fi ;;
  false) if [ "$behind" = 1 ]; then uptodate="not required, branch is behind"; else uptodate="not required, branch is current"; fi ;;
  *) if [ "$behind" = 1 ]; then uptodate="requirement unknown, branch is BEHIND"; else uptodate="requirement unknown, branch is current"; fi ;;
esac
[ "$conflict" = 1 ] && uptodate="$uptodate; CONFLICTS with base"

ci="$passing passing, $running running, $failing failing"
[ "$gates" -gt 0 ] && ci="$ci ($gates gate(s) waiting on review)"
[ "$failing" -gt 0 ] && ci="$ci: $(
  IFS=,
  echo "${failing_names[*]}" | sed 's/,/, /g'
)"

join() {
  local IFS=';'
  local out="$*"
  echo "${out//;/; }"
}

header="PR $pr -> $base"
if [ -n "$deadline" ]; then
  left=$((deadline - $(date +%s)))
  [ "$left" -lt 0 ] && left=0
  header="$header    watch: $((left / 3600))h $(((left % 3600) / 60))m left"
fi

echo "$header"
printf '%-16s %s\n' "Auto-merge" "$auto"
printf '%-16s %s\n' "Up to date" "$uptodate"
printf '%-16s %s\n' "CI" "$ci"
printf '%-16s %s\n' "Approval" "$decision"
printf '%-16s %s\n' "Threads" "$human_open open human (via approval), $bot_blocking Blocker/Major bot, $bot_unclassified unlabeled bot, $bot_minor Minor bot"

if [ ${#todo[@]} -gt 0 ]; then
  printf '%-16s %s\n' "Left to do" "$(join "${todo[@]}")"
  [ ${#waiting[@]} -gt 0 ] && printf '%-16s %s\n' "Waiting on you" "$(join "${waiting[@]}")"
else
  echo
  echo "============================================"
  echo "  GOOD TO GO"
  echo "  Nothing left for the steward to do."
  if [ ${#waiting[@]} -gt 0 ]; then
    echo "  Waiting on you: $(join "${waiting[@]}")"
  else
    echo "  Waiting on: merge"
  fi
  echo "============================================"
fi
exit 0
