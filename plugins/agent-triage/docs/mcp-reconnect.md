# Reconnecting a stuck mcpproxy server

Shared by any skill that calls MCP tools through mcpproxy (`mcp__mcpproxy__call_tool_read` and friends).

## When to use it

A tool call fails with `Server '<name>' is not connected (state: Pending Auth)` (or another "not connected" state). Header-keyed upstreams sometimes drop to this after a failed `initialize` call; mcpproxy then shows "Sign-in required" and suggests `auth login`, which does not apply to them. A restart of that one upstream fixes it.

## How to call it

```
bash ${CLAUDE_PLUGIN_ROOT}/scripts/mcp-reconnect.sh --server <name>
```

Take `<name>` from the error message. Naming the server keeps the helper from touching anything else. Run it once, read the JSON, and act on `.retry` and `.results[].outcome`:

| Outcome | Meaning | You do |
|---|---|---|
| `healthy` | Already connected | Retry the call |
| `connecting` | mcpproxy is still connecting it | Retry the call once |
| `reconnected` | One restart fixed it | Retry the call once. If `held` is set, mention that mcpproxy is holding that many tools for approval |
| `still-failing` | Restarted, still down | Do not retry. Tell the user, quoting `log` |
| `already-tried` | Restarted within the last 10 minutes | Do not retry or re-run. Tell the user once |
| `needs-human` | A restart cannot fix it | Tell the user, with `action` (for example `mcpproxy auth login --server=<name>`, which needs a browser) |
| `would-restart` | `--dry-run` only | Nothing was changed |

`--dry-run` reports what it would do without restarting or recording anything. Exit code: 0 nothing left wrong, 1 something needs attention, 2 mcpproxy could not be queried.

## What it decides

- Only a disconnected, enabled, non-quarantined upstream is restarted.
- An upstream is treated as a real OAuth server, and sent to a human, when `oauth.client_id` is set or it has a token record (`oauth.token_valid`), or when it reports sign-in required and carries no static credential header. It never runs `mcpproxy auth login` to find out: that can open a browser.
- At most one `mcpproxy upstream restart --server <name>` per server per run, and none within the cooldown window (default 10 minutes) of the last one. The record is `mcp-reconnect.tsv` in `${CLAUDE_PLUGIN_DATA}` (a temp file when that is unset); it is safe to delete.
- Tools mcpproxy holds for approval are reported in `held`, never approved.

## What it never does

It runs only `mcpproxy upstream list`, `restart` and `logs`. It never restarts mcpproxy itself (restarting the core leaves it dead), never edits `mcp_config.json`, never prints keys or tokens (log lines are masked), never approves tools, and never opens cmux workspaces or panes.

## What it cannot fix

- A real OAuth sign-in: needs a browser and the user.
- A server that is disabled or quarantined: the user decides.
- A server that is down upstream: it reports `still-failing` with the log lines.
- mcpproxy itself being down (exit 2): the user restarts it, never you.
