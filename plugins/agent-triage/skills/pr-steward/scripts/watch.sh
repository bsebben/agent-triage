#!/usr/bin/env bash
# usage: watch.sh <owner/repo> <pr> <deadline-epoch> [interval-seconds] [gates-file]
# One stdout line per change on the PR, for the Monitor tool. Exits on merge, close or deadline.
set -u

repo=$1
pr=$2
deadline=$3
interval=${4:-60}

here="$(cd "$(dirname "$0")/.." && pwd)"
gates_file="${5:-${PR_STEWARD_GATES:-$here/gates.txt}}"
dir="${TMPDIR:-/tmp}/pr-steward/${repo//\//-}-$pr"
mkdir -p "$dir"
touch "$dir/checks" "$dir/comments" "$dir/status" "$dir/automerge"
me=$(gh api user --jq .login 2>/dev/null || true)

emit() { printf '%s\n' "$*"; }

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

tag_for() {
  local name=$1 desc=$2
  if is_listed_gate "$name"; then
    echo GATE
  elif [ -z "$desc" ] || printf '%s' "$name" | grep -Eiq 'approval|gate|requirement|review|lock|codeowner'; then
    echo 'GATE?'
  else
    echo FAIL
  fi
}

first=0
[ -e "$dir/seeded" ] || first=1

while :; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    emit "EXPIRED the watch window ended"
    exit 0
  fi

  view=$(gh pr view "$pr" -R "$repo" --json state,mergeable,mergeStateStatus,headRefOid,autoMergeRequest 2>/dev/null) || {
    sleep "$interval"
    continue
  }
  case $(jq -r .state <<<"$view") in
    MERGED) emit "MERGED"; exit 0 ;;
    CLOSED) emit "CLOSED"; exit 0 ;;
  esac

  ms=$(jq -r '.mergeable + "/" + .mergeStateStatus' <<<"$view")
  if [ "$ms" != "$(cat "$dir/status")" ]; then
    echo "$ms" >"$dir/status"
    if [ "$first" = 0 ]; then
      case "$ms" in
        CONFLICTING/*) emit "CONFLICT the branch conflicts with its base ($ms)" ;;
        */BEHIND) emit "BEHIND the branch is behind its base ($ms)" ;;
      esac
    fi
  fi

  am=$(jq -r 'if .autoMergeRequest then "on" else "off" end' <<<"$view")
  if [ "$am" != "$(cat "$dir/automerge")" ]; then
    echo "$am" >"$dir/automerge"
    if [ "$first" = 0 ] && [ "$am" = on ]; then
      emit "AUTOMERGE auto-merge was enabled ($ms)"
    fi
  fi

  sha=$(jq -r '.headRefOid[0:7]' <<<"$view")
  # gh exits non-zero while checks fail or are pending, yet still prints the JSON.
  checks=$(gh pr checks "$pr" -R "$repo" --json name,bucket,description,link 2>/dev/null)
  [ -n "$checks" ] || checks='[]'
  jq -r '.[] | select(.bucket=="fail" or .bucket=="cancel") | [.name, .bucket, (.description // ""), (.link // "")] | @tsv' <<<"$checks" |
    while IFS=$'\t' read -r name bucket desc link; do
      key="$sha|$name|$bucket"
      grep -qxF "$key" "$dir/checks" && continue
      echo "$key" >>"$dir/checks"
      [ "$first" = 1 ] && continue
      emit "CI $(tag_for "$name" "$desc") $name [$bucket] ${desc:-no description} $link"
    done
  pending=$(jq '[.[] | select(.bucket=="pending")] | length' <<<"$checks")
  total=$(jq 'length' <<<"$checks")
  if [ "$pending" = 0 ] && [ "$total" != 0 ] && ! grep -qxF "$sha|settled" "$dir/checks"; then
    echo "$sha|settled" >>"$dir/checks"
    if [ "$first" = 0 ]; then
      fails=$(jq -r '[.[] | select(.bucket=="fail") | .name] | join(", ")' <<<"$checks")
      emit "CI_SETTLED no checks pending; failing: ${fails:-none}"
    fi
  fi

  {
    gh api "repos/$repo/pulls/$pr/comments" --paginate --jq '.[] | "rc:\(.id)\t\(.user.login)\t\(.path):\(.line // .original_line // 0)\t\(.body | gsub("<!--[^>]*-->"; "") | gsub("\n"; " ") | gsub("^ +"; "") | .[0:220])"'
    gh api "repos/$repo/issues/$pr/comments" --paginate --jq '.[] | "ic:\(.id)\t\(.user.login)\t-\t\(.body | gsub("<!--[^>]*-->"; "") | gsub("\n"; " ") | gsub("^ +"; "") | .[0:220])"'
    gh api "repos/$repo/pulls/$pr/reviews" --paginate --jq '.[] | select(.body != "" or .state == "CHANGES_REQUESTED") | "rv:\(.id)\t\(.user.login)\t\(.state)\t\(.body | gsub("<!--[^>]*-->"; "") | gsub("\n"; " ") | gsub("^ +"; "") | .[0:220])"'
  } 2>/dev/null |
    while IFS=$'\t' read -r id author where body; do
      [ -n "$id" ] || continue
      [ "$author" = "$me" ] && continue
      grep -qxF "$id" "$dir/comments" && continue
      echo "$id" >>"$dir/comments"
      [ "$first" = 1 ] && continue
      emit "COMMENT $id $author $where: $body"
    done

  if [ "$first" = 1 ]; then
    touch "$dir/seeded"
    first=0
  fi
  sleep "$interval"
done
