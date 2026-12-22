#!/usr/bin/env bash
# usage: mcp-reconnect.sh [--server NAME]... [--dry-run] [--wait SECS] [--cooldown SECS] [--tail N]
#
# Restarts mcpproxy upstream servers that are stuck disconnected but only need a per-server restart,
# then reports what happened as JSON on stdout. Restarts at most once per server per run, and at most
# once per cooldown window across runs (state file), so a watcher cannot drive a restart loop.
#
# Without --server it looks at every enabled upstream; with --server it only touches the named ones.
#
# Outcome per server:
#   healthy        already connected, nothing done
#   connecting     mcpproxy is still connecting it; nothing done, retry shortly
#   reconnected    restarted and connected again (`held` lists tools mcpproxy is holding for approval)
#   still-failing  restarted, still down (`log` has the relevant recent lines)
#   already-tried  restarted within the cooldown window; not restarted again
#   needs-human    a restart cannot fix it (OAuth sign-in, quarantined or disabled server, unknown name)
#   would-restart  --dry-run only
#
# stdout: {"retry": bool, "results": [...]}; `retry` is true when a failed call is worth repeating.
# exit: 0 nothing left wrong, 1 something still needs attention, 2 mcpproxy could not be queried.
#
# Only `mcpproxy upstream list|restart|logs` are ever run. It never touches the mcpproxy process,
# its config, credentials or tool approvals, and never runs `auth login` (that can open a browser).
#
# env: MCPPROXY_BIN, MCP_RECONNECT_WAIT (seconds to wait after a restart, default 6),
#      MCP_RECONNECT_COOLDOWN (default 600), MCP_RECONNECT_LOG_LINES (lines scanned, default 40),
#      MCP_RECONNECT_STATE (state file; default CLAUDE_PLUGIN_DATA/mcp-reconnect.tsv)
set -u

bin=${MCPPROXY_BIN:-mcpproxy}
wait_secs=${MCP_RECONNECT_WAIT:-6}
cooldown=${MCP_RECONNECT_COOLDOWN:-600}
tail_n=${MCP_RECONNECT_LOG_LINES:-40}
state=${MCP_RECONNECT_STATE:-${CLAUDE_PLUGIN_DATA:+$CLAUDE_PLUGIN_DATA/mcp-reconnect.tsv}}
state=${state:-${TMPDIR:-/tmp}/agent-triage-mcp-reconnect.tsv}
dry_run=0
servers=()

while [ $# -gt 0 ]; do
  case "$1" in
    --server) shift; [ -n "${1:-}" ] || { echo "--server needs a name" >&2; exit 64; }; servers+=("$1") ;;
    --dry-run) dry_run=1 ;;
    --wait) shift; wait_secs=${1:-} ;;
    --cooldown) shift; cooldown=${1:-} ;;
    --tail) shift; tail_n=${1:-} ;;
    *) echo "unknown argument: $1" >&2; exit 64 ;;
  esac
  shift
done
for v in "$wait_secs" "$cooldown" "$tail_n"; do
  [[ "$v" =~ ^[0-9]+$ ]] || { echo "wait, cooldown and tail must be whole numbers" >&2; exit 64; }
done
command -v jq >/dev/null 2>&1 || { echo "jq is required" >&2; exit 2; }

now=$(date +%s)

# One server's class. connected is the only health signal that matters for a restart; the rest picks
# why it is down. A real OAuth server has a client_id or a token record, or says sign-in is required
# without any static credential header (the shape of a header-keyed server's false "Pending Auth").
# shellcheck disable=SC2016
classify_prog='
  def real_oauth: ((.oauth.client_id // "") != "")
    or ((.oauth | type) == "object" and (.oauth | has("token_valid")));
  def login_required: ((.error_code // "") == "MCPX_OAUTH_LOGIN_REQUIRED")
    or ((.health.action // "") == "login")
    or ((.status // "") == "pending auth")
    or ((.health.summary // "") | test("sign-in required"; "i"));
  def static_credential: ((.headers // {}) | length) > 0;
  [.[] | select(.name == $n)][0] as $s
  | if $s == null then "unknown"
    else $s | if (.enabled == false) or ((.health.admin_state // "enabled") != "enabled") then "disabled"
      elif .quarantined == true then "quarantined"
      elif .connected == true then "healthy"
      elif .connecting == true then "connecting"
      elif real_oauth then "oauth"
      elif login_required and (static_credential | not) then "oauth"
      else "restartable" end
    end'

# shellcheck disable=SC2016
held_prog='
  [.[] | select(.name == $n)][0].quarantine // {}
  | {changed: (.changed_count // 0), pending: (.pending_count // 0), blocked: (.blocked_count // 0)}
  | if (.changed + .pending + .blocked) > 0 then . else null end'

# Secrets can show up in upstream logs; mask the value after common credential words.
# shellcheck disable=SC2016
redact_prog='
  split("\n") | map(select(length > 0)) | map(.[0:300]
    | gsub("(?<k>bearer|api[-_]?key|token|secret|authorization|password)(?<s>[\"\u0027:= ]+)(?:(?:bearer|basic) +)?[^\\s\",]+";
           "\(.k)\(.s)[redacted]"; "i"))'

fetch_list() {
  local out
  out=$("$bin" upstream list --json 2>/dev/null) || return 1
  jq -e 'type == "array"' >/dev/null 2>&1 <<<"$out" || return 1
  printf '%s' "$out"
}

classify() { jq -r --arg n "$2" "$classify_prog" <<<"$1"; }
held() { jq -c --arg n "$2" "$held_prog" <<<"$1"; }

state_get() { [ -r "$state" ] && awk -F'\t' -v n="$1" '$1 == n { l = $0 } END { print l }' "$state"; }

state_put() {
  local tmp
  mkdir -p "$(dirname "$state")" 2>/dev/null || return 0
  tmp=$(mktemp "$state.XXXXXX") || return 0
  {
    [ -r "$state" ] && awk -F'\t' -v n="$1" -v now="$now" '$1 != n && now - $2 < 86400' "$state"
    printf '%s\t%s\t%s\n' "$1" "$now" "$2"
  } >"$tmp" && mv "$tmp" "$state"
}

recent_log() {
  "$bin" upstream logs --server "$1" --tail "$tail_n" 2>&1 |
    grep -Ei 'warn|error|fail|oauth|initialize|refused|timeout|unauthori|40[13]' |
    tail -n 5 | jq -R -s -c "$redact_prog"
}

results='[]'
add_result() { # name outcome detail [action] [held-json] [log-json]
  results=$(jq -c --arg name "$1" --arg outcome "$2" --arg detail "$3" --arg action "${4:-}" \
    --argjson held "${5:-null}" --argjson log "${6:-null}" \
    '. + [{name: $name, outcome: $outcome, detail: $detail,
           action: (if $action == "" then null else $action end), held: $held, log: $log}]' <<<"$results")
}

list=$(fetch_list) || {
  jq -n '{retry: false, results: [], error: "could not query mcpproxy (is it running?); not restarting it"}'
  exit 2
}

explicit=0
if [ ${#servers[@]} -gt 0 ]; then
  explicit=1
else
  while IFS= read -r n; do servers+=("$n"); done < <(jq -r '.[].name' <<<"$list")
fi

for name in "${servers[@]}"; do
  cls=$(classify "$list" "$name")
  case "$cls" in
    healthy)
      [ "$explicit" = 1 ] && add_result "$name" healthy "connected" "" "$(held "$list" "$name")"
      ;;
    connecting)
      add_result "$name" connecting "mcpproxy is still connecting it; retry shortly"
      ;;
    disabled)
      [ "$explicit" = 1 ] && add_result "$name" needs-human "server is disabled; a restart would not enable it" \
        "mcpproxy upstream enable $name"
      ;;
    quarantined)
      add_result "$name" needs-human "server is quarantined by mcpproxy; a restart cannot release it" \
        "mcpproxy upstream inspect $name"
      ;;
    unknown)
      add_result "$name" needs-human "no upstream named '$name' in mcpproxy upstream list"
      ;;
    oauth)
      add_result "$name" needs-human "OAuth sign-in is required; this needs a browser, not a restart" \
        "mcpproxy auth login --server=$name"
      ;;
    restartable)
      prev=$(state_get "$name")
      if [ -n "$prev" ]; then
        prev_at=$(cut -f2 <<<"$prev")
        prev_outcome=$(cut -f3 <<<"$prev")
        age=$((now - prev_at))
        if [ "$age" -lt "$cooldown" ]; then
          add_result "$name" already-tried \
            "restarted ${age}s ago (result: $prev_outcome); not restarting again for $((cooldown - age))s" \
            "" "$(held "$list" "$name")"
          continue
        fi
      fi
      if [ "$dry_run" = 1 ]; then
        add_result "$name" would-restart "disconnected; would run: mcpproxy upstream restart --server $name"
        continue
      fi
      state_put "$name" restarting
      if ! out=$("$bin" upstream restart --server "$name" 2>&1); then
        state_put "$name" still-failing
        detail=$(printf '%s' "$out" | head -n 1 | cut -c1-200)
        add_result "$name" still-failing "restart command failed: ${detail:-no output}" "" "null" "$(recent_log "$name")"
        continue
      fi
      i=0
      ok=0
      while :; do
        if cur=$(fetch_list) && [ "$(classify "$cur" "$name")" = healthy ]; then ok=1; break; fi
        [ "$i" -ge "$wait_secs" ] && break
        i=$((i + 1))
        sleep 1
      done
      if [ "$ok" = 1 ]; then
        state_put "$name" reconnected
        h=$(held "$cur" "$name")
        add_result "$name" reconnected "connected again after one restart" "" "$h"
      else
        state_put "$name" still-failing
        add_result "$name" still-failing "still not connected ${wait_secs}s after one restart" "" "null" "$(recent_log "$name")"
      fi
      ;;
  esac
done

jq -n --argjson r "$results" '{
  retry: any($r[]; .outcome == "healthy" or .outcome == "reconnected" or .outcome == "connecting"),
  results: $r}'
jq -e 'all(.[]; .outcome == "healthy" or .outcome == "reconnected" or .outcome == "connecting" or .outcome == "would-restart")' \
  >/dev/null <<<"$results"
[ $? -eq 0 ] && exit 0
exit 1
