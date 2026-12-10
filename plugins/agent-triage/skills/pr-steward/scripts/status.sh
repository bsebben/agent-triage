#!/usr/bin/env bash
# usage: status.sh <owner/repo> <pr> [deadline-epoch]
# Read-only status block for a PR; prints a GOOD TO GO banner when nothing is left for the steward.
set -u

repo=$1
pr=$2
deadline=${3:-}

stdout_is_tty=0
[ -t 1 ] && stdout_is_tty=1
here="$(cd "$(dirname "$0")/.." && pwd)"
gates_file="${PR_STEWARD_GATES:-$here/gates.txt}"
policy_file="${PR_STEWARD_POLICY:-${CLAUDE_PLUGIN_DATA:+$CLAUDE_PLUGIN_DATA/repo-policy.json}}"
verdicts_file="${PR_STEWARD_VERDICTS:-${CLAUDE_PLUGIN_DATA:+$CLAUDE_PLUGIN_DATA/ci-verdicts.tsv}}"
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

# Latest steward verdict for a build as "verdict<TAB>reason". It only counts while the check's
# description still matches (a retry that fails again changes it) and is under 24h old.
build_verdict() {
  [ -r "${verdicts_file:-}" ] || return 0
  awk -F'\t' -v u="$1" -v d="$2" -v now="$(date +%s)" \
    '$1 == u && $3 == d && now - $4 < 86400 { v = $2; r = $5 } END { if (v != "") print v "\t" r }' "$verdicts_file"
}

hyperlink() {
  if [ "$stdout_is_tty" = 1 ]; then printf '\e]8;;%s\e\\%s\e]8;;\e\\' "$1" "$2"; else printf '%s' "$1"; fi
}

# Names jobs left in `waiting` behind a failed one; needs BUILDKITE_API_TOKEN, prints nothing without it.
stuck_jobs() {
  [ -n "${BUILDKITE_API_TOKEN:-}" ] || return 0
  curl -fsS --max-time 10 -H "Authorization: Bearer $BUILDKITE_API_TOKEN" \
    "https://api.buildkite.com/v2/organizations/$1/pipelines/$2/builds/$3" 2>/dev/null |
    jq -r '[.jobs[]? | select(.type == "script" and (.state == "waiting" or .state == "waiting_failed")) | (.name // .step_key // "unnamed job")] | join(", ")' 2>/dev/null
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
[ "$behind" = 1 ] && [ "$auto" = on ] && [ "$required" != false ] && needs_update=1
behind_idle=0
[ "$behind" = 1 ] && [ "$auto" = off ] && [ "$required" = true ] && behind_idle=1

# gh exits non-zero while checks fail or are pending, yet still prints the JSON.
checks=$(gh pr checks "$pr" -R "$repo" --json name,bucket,link,description 2>/dev/null)
[ -n "$checks" ] || checks='[]'
passing=0 running=0 gates=0
failing_names=()
failing_links=()
failing_descs=()
# Unit separator, not tab: tab is IFS whitespace, so an empty link would shift the fields.
while IFS=$'\x1f' read -r name bucket link desc; do
  [ -n "$name" ] || continue
  case "$bucket" in
    pass | skipping) passing=$((passing + 1)) ;;
    pending)
      if is_listed_gate "$name"; then gates=$((gates + 1)); else running=$((running + 1)); fi
      ;;
    fail | cancel)
      if is_listed_gate "$name"; then gates=$((gates + 1)); else failing_names+=("$name"); failing_links+=("$link"); failing_descs+=("$desc"); fi
      ;;
  esac
done < <(jq -r '.[] | [.name, .bucket, (.link // ""), (.description // "")] | join("\u001f")' <<<"$checks")
failing=${#failing_names[@]}

# The steward's Buildkite access is read-only, so a flaky build can only be retried by hand.
# Whether a failure is flaky or real is the steward's call, recorded by record-verdict.sh.
retry_labels=() retry_urls=() retry_reasons=() retry_stuck=()
real_labels=() real_urls=() real_reasons=()
unk_labels=() unk_urls=()
seen_builds=" "
buildkite_re='^https://buildkite\.com/([^/]+)/([^/]+)/builds/([0-9]+)'
for ((i = 0; i < ${#failing_links[@]}; i++)); do
  [[ "${failing_links[$i]}" =~ $buildkite_re ]] || continue
  url=${BASH_REMATCH[0]} label="build #${BASH_REMATCH[3]}"
  case "$seen_builds" in *" $url "*) continue ;; esac
  seen_builds+="$url "
  verdict=$(build_verdict "$url" "${failing_descs[$i]}")
  reason=${verdict#*$'\t'}
  case "${verdict%%$'\t'*}" in
    flaky)
      retry_urls+=("$url") retry_labels+=("$label") retry_reasons+=("$reason")
      retry_stuck+=("$(stuck_jobs "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}")")
      ;;
    real) real_urls+=("$url") real_labels+=("$label") real_reasons+=("$reason") ;;
    *) unk_urls+=("$url") unk_labels+=("$label") ;;
  esac
done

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
[ "$behind_idle" = 1 ] && waiting+=("branch is behind; steward updates it once auto-merge is on")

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

OK='✅'
PENDING='⏳'
FIX='❌'
LOOK='👀'
NONE='--'

if [ "$conflict" = 1 ] || [ "$needs_update" = 1 ]; then up_mark=$FIX
elif [ "$behind_idle" = 1 ]; then up_mark=$LOOK
else up_mark=$OK; fi

total=$((passing + running + gates + failing))
if [ "$failing" -gt 0 ]; then ci_mark=$FIX
elif [ "$running" -gt 0 ] || [ "$total" = 0 ]; then ci_mark=$PENDING
elif [ "$gates" -gt 0 ]; then ci_mark=$LOOK
else ci_mark=$OK; fi
[ "$total" = 0 ] && ci="no checks reported yet"

case "$decision" in
  APPROVED | NONE) approval_mark=$OK ;;
  CHANGES_REQUESTED) approval_mark=$FIX ;;
  *) approval_mark=$LOOK ;;
esac

if [ "$bot_blocking" -gt 0 ] || [ "$bot_unclassified" -gt 0 ]; then bot_mark=$FIX; else bot_mark=$OK; fi
if [ "$human_open" -gt 0 ]; then human_mark=$LOOK; else human_mark=$OK; fi
if [ "$draft" = true ]; then draft_mark=$LOOK; draft_text="draft"; else draft_mark=$OK; draft_text="ready for review"; fi

labels=("Auto-merge" "Draft" "Up to date" "CI" "Approval" "Bot threads" "Human threads")
marks=("$NONE" "$draft_mark" "$up_mark" "$ci_mark" "$approval_mark" "$bot_mark" "$human_mark")
details=("$auto" "$draft_text" "$uptodate" "$ci" "$decision" \
  "$bot_blocking Blocker/Major, $bot_unclassified unlabeled, $bot_minor Minor" \
  "$human_open open (counted through approval)")

dw=6
for d in "${details[@]}"; do [ ${#d} -gt "$dw" ] && dw=${#d}; done
repeat() { local out="" i; for ((i = 0; i < $2; i++)); do out+=$1; done; printf '%s' "$out"; }
seg="$(repeat ─ 15)%s$(repeat ─ 8)%s$(repeat ─ $((dw + 2)))"
# shellcheck disable=SC2059
top="╭$(printf "$seg" ┬ ┬)╮"
# shellcheck disable=SC2059
mid="├$(printf "$seg" ┼ ┼)┤"
# shellcheck disable=SC2059
bottom="╰$(printf "$seg" ┴ ┴)╯"

echo "$header"
echo "$top"
printf '│ %-13s │ %-6s │ %-*s │\n' "Check" "Status" "$dw" "Detail"
echo "$mid"
for i in "${!labels[@]}"; do
  printf '│ %-13s │ %s     │ %-*s │\n' "${labels[$i]}" "${marks[$i]}" "$dw" "${details[$i]}"
done
echo "$bottom"

if [ ${#todo[@]} -gt 0 ]; then
  printf '%-19s %s\n' "Left to do" "$(join "${todo[@]}")"
  if [ ${#retry_urls[@]} -gt 0 ]; then
    links=""
    for i in "${!retry_urls[@]}"; do links+="$(hyperlink "${retry_urls[$i]}" "${retry_labels[$i]}")  "; done
    printf '%-19s %s\n' "Needs manual retry" "${links%  }"
    for i in "${!retry_urls[@]}"; do
      [ -n "${retry_reasons[$i]}" ] && printf '%-19s %s\n' "" "${retry_labels[$i]} looks flaky: ${retry_reasons[$i]}"
    done
    printf '%-19s %s\n' "" "Steward has read-only Buildkite access and can't retry. Press \"Retry failures\"."
    for i in "${!retry_urls[@]}"; do
      if [ -n "${retry_stuck[$i]}" ]; then
        printf '%-19s %s\n' "Stuck in waiting" "${retry_labels[$i]}: ${retry_stuck[$i]}"
      fi
    done
    [ -z "${BUILDKITE_API_TOKEN:-}" ] && printf '%-19s %s\n' "" "Jobs downstream of the failure may be stuck in waiting; open the build to check (set BUILDKITE_API_TOKEN to have them named here)."
  fi
  for i in "${!real_urls[@]}"; do
    printf '%-19s %s\n' "Failing build" "$(hyperlink "${real_urls[$i]}" "${real_labels[$i]}")  real failure, steward is fixing it${real_reasons[$i]:+: ${real_reasons[$i]}}"
  done
  for i in "${!unk_urls[@]}"; do
    printf '%-19s %s\n' "Failing build" "$(hyperlink "${unk_urls[$i]}" "${unk_labels[$i]}")  not analysed yet"
  done
  [ ${#waiting[@]} -gt 0 ] && printf '%-19s %s\n' "Waiting on you" "$(join "${waiting[@]}")"
else
  G1="▄▀▀▀" G2="█ ▀█" G3="▀▄▄▀"
  O1="▄▀▀▄" O2="█  █" O3="▀▄▄▀"
  D1="█▀▀▄" D2="█  █" D3="█▄▄▀"
  T1="▀█▀" T2=" █ " T3=" █ "
  art1="$G1 $O1 $O1 $D1   $T1 $O1   $G1 $O1"
  art2="$G2 $O2 $O2 $D2   $T2 $O2   $G2 $O2"
  art3="$G3 $O3 $O3 $D3   $T3 $O3   $G3 $O3"
  headline="GOOD TO GO: nothing left for the steward to do."
  if [ ${#waiting[@]} -gt 0 ]; then
    tail_text="Waiting on you: $(join "${waiting[@]}")"
  else
    tail_text="Waiting on: merge"
  fi

  # Each emoji counts as one character but two terminal cells.
  inner=${#art1}
  [ $((${#headline} + 3)) -gt "$inner" ] && inner=$((${#headline} + 3))
  [ $((${#tail_text} + 3)) -gt "$inner" ] && inner=$((${#tail_text} + 3))
  art_row() {
    local lead=$(((inner - ${#1}) / 2))
    printf '│ %*s%s%*s │\n' "$lead" '' "$1" $((inner - ${#1} - lead)) ''
  }
  emoji_row() { printf '│ %s %s%*s │\n' "$1" "$2" $((inner - ${#2} - 3)) ''; }

  echo
  echo "✨ $(repeat ━ $((inner - 2))) ✨"
  echo "╭$(repeat ─ $((inner + 2)))╮"
  art_row ""
  art_row "$art1"
  art_row "$art2"
  art_row "$art3"
  art_row ""
  emoji_row 🚀 "$headline"
  emoji_row 🎉 "$tail_text"
  echo "╰$(repeat ─ $((inner + 2)))╯"
  echo "✨ $(repeat ━ $((inner - 2))) ✨"
fi
exit 0
