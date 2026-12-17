#!/usr/bin/env bash
# usage: status.sh [--plain|--rich] [--width N] <owner/repo> <pr> [deadline-epoch]
# Read-only status block for a PR; prints a GOOD TO GO banner when nothing is left for the steward.
#
# Layout: a box-drawing table with emoji marks. Not on a TTY (how the steward runs it) it is 80
# columns wide with a bare URL for links, so it can be pasted into a fenced block; on a TTY it is
# sized to the terminal and links are terminal hyperlinks. --plain swaps in ASCII borders and marks.
#   --plain / --rich   force a layout (env PR_STEWARD_PLAIN=1|0)
#   --width N          output width, minimum 60 (env PR_STEWARD_WIDTH)
set -u

stdout_is_tty=0
[ -t 1 ] && stdout_is_tty=1
plain=0
case "${PR_STEWARD_PLAIN:-}" in 1) plain=1 ;; 0) plain=0 ;; esac
width=${PR_STEWARD_WIDTH:-}
positional=()
while [ $# -gt 0 ]; do
  case "$1" in
    --plain) plain=1 ;;
    --rich) plain=0 ;;
    --width) shift; width=${1:-} ;;
    --width=*) width=${1#--width=} ;;
    *) positional+=("$1") ;;
  esac
  shift
done
repo=${positional[0]:?usage: status.sh [--plain|--rich] [--width N] <owner/repo> <pr> [deadline-epoch]}
pr=${positional[1]:?usage: status.sh [--plain|--rich] [--width N] <owner/repo> <pr> [deadline-epoch]}
deadline=${positional[2]:-}

if ! [[ "$width" =~ ^[0-9]+$ ]]; then
  if [ "$stdout_is_tty" = 1 ]; then width=${COLUMNS:-$(tput cols 2>/dev/null)}; else width=80; fi
  [[ "$width" =~ ^[0-9]+$ ]] || width=80
fi
[ "$width" -lt 60 ] && width=60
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
  if [ "$stdout_is_tty" = 1 ] && [ "$plain" = 0 ]; then printf '\e]8;;%s\e\\%s\e]8;;\e\\' "$1" "$2"; else printf '%s' "$1"; fi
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

# Reads text on stdin and breaks it at spaces to the given width (hard-breaks a longer word).
wrap() { fold -s -w "$1" | sed 's/[[:space:]]*$//'; }

# kv <label> <text>: a "Label   text" line, text wrapped under itself. Text carrying a terminal
# hyperlink is left alone, since the escape bytes would count toward the width.
kv() {
  local label=$1 text=$2 line first=1
  if [[ "$text" == *$'\e'* ]]; then
    printf '%-19s %s\n' "$label" "$text"
    return
  fi
  while IFS= read -r line; do
    printf '%-19s %s\n' "$([ "$first" = 1 ] && printf '%s' "$label")" "$line"
    first=0
  done < <(printf '%s\n' "$text" | wrap $((width - 20)))
}

header="PR $pr -> $base"
if [ -n "$deadline" ]; then
  left=$((deadline - $(date +%s)))
  [ "$left" -lt 0 ] && left=0
  header="$header    watch: $((left / 3600))h $(((left % 3600) / 60))m left"
fi

if [ "$plain" = 1 ]; then
  OK='OK' PENDING='WAIT' FIX='FIX' LOOK='YOU'
else
  OK='✅' PENDING='⏳' FIX='❌' LOOK='👀'
fi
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

# Display width of the first three columns plus borders: "| " 13 " | " 6 " | " ... " |".
maxdw=$((width - 29))
dw=6
for d in "${details[@]}"; do [ ${#d} -gt "$dw" ] && dw=${#d}; done
[ "$dw" -gt "$maxdw" ] && dw=$maxdw
repeat() { local out="" i; for ((i = 0; i < $2; i++)); do out+=$1; done; printf '%s' "$out"; }
if [ "$plain" = 1 ]; then
  vt='|' hz='-' tl='+' tm='+' tr='+' ml='+' mm='+' mr='+' bl='+' bm='+' br='+'
else
  vt='│' hz='─' tl='╭' tm='┬' tr='╮' ml='├' mm='┼' mr='┤' bl='╰' bm='┴' br='╯'
fi
rule() { echo "$1$(repeat "$hz" 15)$2$(repeat "$hz" 8)$2$(repeat "$hz" $((dw + 2)))$3"; }
# A mark is one emoji (two cells) or ASCII; either way the cell is six wide.
mark_cell() { if [ "$plain" = 1 ]; then printf '%-6s' "$1"; else printf '%s    ' "$1"; fi; }
table_row() {
  local label=$1 mark=$2 detail=$3 line first=1
  while IFS= read -r line; do
    printf '%s %-13s %s %s %s %-*s %s\n' "$vt" "$([ "$first" = 1 ] && printf '%s' "$label")" "$vt" \
      "$([ "$first" = 1 ] && mark_cell "$mark" || mark_cell '  ')" "$vt" "$dw" "$line" "$vt"
    first=0
  done < <(printf '%s\n' "$detail" | wrap "$dw")
}

echo "$header"
rule "$tl" "$tm" "$tr"
printf '%s %-13s %s %-6s %s %-*s %s\n' "$vt" "Check" "$vt" "Status" "$vt" "$dw" "Detail" "$vt"
rule "$ml" "$mm" "$mr"
for i in "${!labels[@]}"; do
  table_row "${labels[$i]}" "${marks[$i]}" "${details[$i]}"
done
rule "$bl" "$bm" "$br"

if [ ${#todo[@]} -gt 0 ]; then
  kv "Left to do" "$(join "${todo[@]}")"
  if [ ${#retry_urls[@]} -gt 0 ]; then
    links=""
    for i in "${!retry_urls[@]}"; do links+="$(hyperlink "${retry_urls[$i]}" "${retry_labels[$i]}")  "; done
    kv "Needs manual retry" "${links%  }"
    for i in "${!retry_urls[@]}"; do
      [ -n "${retry_reasons[$i]}" ] && kv "" "${retry_labels[$i]} looks flaky: ${retry_reasons[$i]}"
    done
    kv "" "Steward has read-only Buildkite access and can't retry. Press \"Retry failures\"."
    for i in "${!retry_urls[@]}"; do
      if [ -n "${retry_stuck[$i]}" ]; then
        kv "Stuck in waiting" "${retry_labels[$i]}: ${retry_stuck[$i]}"
      fi
    done
    [ -z "${BUILDKITE_API_TOKEN:-}" ] && kv "" "Jobs downstream of the failure may be stuck in waiting; open the build to check (set BUILDKITE_API_TOKEN to have them named here)."
  fi
  for i in "${!real_urls[@]}"; do
    kv "Failing build" "$(hyperlink "${real_urls[$i]}" "${real_labels[$i]}")  real failure, steward is fixing it${real_reasons[$i]:+: ${real_reasons[$i]}}"
  done
  for i in "${!unk_urls[@]}"; do
    kv "Failing build" "$(hyperlink "${unk_urls[$i]}" "${unk_labels[$i]}")  not analysed yet"
  done
  [ ${#waiting[@]} -gt 0 ] && kv "Waiting on you" "$(join "${waiting[@]}")"
else
  headline="GOOD TO GO: nothing left for the steward to do."
  if [ ${#waiting[@]} -gt 0 ]; then
    tail_text="Waiting on you: $(join "${waiting[@]}")"
  else
    tail_text="Waiting on: merge"
  fi

  if [ "$plain" = 1 ]; then
    tail_lines=()
    while IFS= read -r line; do tail_lines+=("$line"); done < <(printf '%s\n' "$tail_text" | wrap $((width - 4)))
    inner=${#headline}
    for line in "${tail_lines[@]}"; do [ ${#line} -gt "$inner" ] && inner=${#line}; done
    echo
    echo "+$(repeat - $((inner + 2)))+"
    printf '| %-*s |\n' "$inner" "$headline"
    for line in "${tail_lines[@]}"; do printf '| %-*s |\n' "$inner" "$line"; done
    echo "+$(repeat - $((inner + 2)))+"
  else
    G1="▄▀▀▀" G2="█ ▀█" G3="▀▄▄▀"
    O1="▄▀▀▄" O2="█  █" O3="▀▄▄▀"
    D1="█▀▀▄" D2="█  █" D3="█▄▄▀"
    T1="▀█▀" T2=" █ " T3=" █ "
    art1="$G1 $O1 $O1 $D1   $T1 $O1   $G1 $O1"
    art2="$G2 $O2 $O2 $D2   $T2 $O2   $G2 $O2"
    art3="$G3 $O3 $O3 $D3   $T3 $O3   $G3 $O3"

    # Each emoji counts as one character but two terminal cells; text rows start after "│ 🎉 ".
    tail_lines=()
    while IFS= read -r line; do tail_lines+=("$line"); done < <(printf '%s\n' "$tail_text" | wrap $((width - 7)))
    inner=${#art1}
    [ $((${#headline} + 3)) -gt "$inner" ] && inner=$((${#headline} + 3))
    for line in "${tail_lines[@]}"; do [ $((${#line} + 3)) -gt "$inner" ] && inner=$((${#line} + 3)); done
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
    emoji_row 🎉 "${tail_lines[0]}"
    for line in "${tail_lines[@]:1}"; do emoji_row '  ' "$line"; done
    echo "╰$(repeat ─ $((inner + 2)))╯"
    echo "✨ $(repeat ━ $((inner - 2))) ✨"
  fi
fi
exit 0
