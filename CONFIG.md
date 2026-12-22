# Configuration Reference

Agent Triage is configured via a `config.json` file in the project root. Copy the example to get started:

```bash
cp config.example.json config.json
```

## Defaults

Most fields have sensible defaults. A minimal config only needs cmux paths (auto-detected on macOS):

```json
{
  "port": 7777,
  "defaultDirectory": null,
  "cmux": { "binary": null, "socket": null },
  "tabs": {
    "loops": { "enabled": true },
    "tickets": { "enabled": true },
    "pulls": { "enabled": true }
  }
}
```

Fields set to `null` are auto-detected at startup. The server logs what it found so you can verify.

## Max Sessions

The `maxSessions` field sets a hard cap on the number of concurrent workspaces. When set to `null` (default), there is no limit. Set it to a positive integer to enforce a maximum:

```json
{
  "maxSessions": 6
}
```

When the limit is reached:
- "New Session" and "New Terminal" buttons are disabled in the UI
- The server returns `429 Too Many Requests` on workspace creation endpoints
- A toast notification appears at the top of the Workspaces tab

The count is based on unique active (non-dismissed) workspaces.

## Default Directory

The `defaultDirectory` field controls where the "New Session" and "New Terminal" toolbar buttons open. When set to `null` (default), new workspaces open in your home directory. Set it to an absolute path to always start in a specific location:

```json
{
  "defaultDirectory": "/Users/you/workspace"
}
```

Per-group buttons (inside workspace groups) still open in that group's directory regardless of this setting.

## Tabs

All tabs live under the `tabs` key and are enabled by default. Each tab auto-detects its dependencies at startup. If a dependency is missing, the tab stays visible with a helpful message. Set `enabled: false` to hide a tab entirely.

| Tab | Dependency | What happens when missing |
|-----|-----------|--------------------------|
| Loops | claude-loops plugin | Shows install link |
| Pulls | `gh` CLI | Shows install instructions |
| Tickets | mcpproxy or Runlayer Jira MCP | Shows setup hint |

Each tab module defines its own defaults. See the `defaults` export in each `src/tabs/*.js` file for available options.

### Pulls Tab

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `orgFilter` | string | `null` | GitHub org to filter PRs by. `null` shows every org |
| `deployStatus` | boolean | `true` | Show deploy-status dots on merged PRs. Inert unless a deploy-status API URL is set |
| `deployStatusUrl` | string | `null` | Base URL of the deploy-status API backing those dots, or set `DEPLOY_STATUS_API_URL`. `null` disables the feature |
| `offBaseComment` | string | `null` | Comment text for the "Suggest a stack" drawer action, or set `OFF_BASE_COMMENT`. The action appears on Reviews PRs that target a non-default branch without being in a stack, and asks for confirmation before posting. `null` hides it |
| `ignoredChecks` | array of strings | `[]` | Names of checks to leave out of a PR's CI status, such as approval gates that stay red until someone reviews, e.g. `["org/approval-gate"]`. Matched exactly against the check name GitHub shows. An ignored check still counts towards whether a PR is highlighted as ready to merge |

#### Nav badge

The tab's badge shows up to two pills, each omitted when its count is zero:

| Pill | Colour | Counts |
|------|--------|--------|
| yours | blue | your own open PRs that are approved, have review comments, failed the merge queue, or have failing CI |
| reviews | yellow | PRs where you still have an open review request — the same set the Reviews sub-tab shows with "Pending only" on |

Two separate pills rather than one `a / b` figure: a single pill reads as a ratio. The blue/yellow pairing is the widest-separated pair among the existing colour tokens, and each pill has its own tooltip, so the distinction never rests on colour alone.

GitHub's search keeps returning a PR for a while after your review consumes the request, so each result is checked against the PR's own list of requested reviewers before it counts. A PR whose author re-requests your review counts again.

**Review requests routed to you only via a team are not counted or listed.** That search matches several hundred PRs against a 100-row fetch ceiling, so any count drawn from it is silently truncated — and it is dominated by PRs a teammate will pick up instead. Both pills come from searches that fit well inside the ceiling, so both are exact.

### Tickets Tab

The tickets tab is optional. Without a Jira connection it shows a setup hint and the rest of the dashboard works normally.

Two transports are supported, tried in order:

1. **mcpproxy** (auto-detected) — No config needed. If `mcpproxy` is installed with a healthy Jira upstream, it is used automatically.

2. **Runlayer** (auto-detected URL, key required) — Connects directly to a Runlayer-hosted Jira MCP server. The server URL is auto-detected from your Claude Code MCP config (`~/.claude.json`). You only need to supply a **user API key**.

#### Runlayer setup (if not using mcpproxy)

**Step 1** — Add the Jira MCP server to Claude Code (if you haven't already):

```bash
claude mcp add --transport http --scope user jiraconfluencegusto \
  https://<your-org>.runlayer.com/api/v1/proxy/<jira-server-uuid>/mcp
```

**Step 2** — Add your Runlayer user API key to `config.json`:

```json
{
  "tabs": {
    "tickets": {
      "runlayerUserApiKey": "rl_..."
    }
  }
}
```

Or set it as an environment variable instead:

```bash
export RUNLAYER_USER_KEY="rl_..."
```

> **Note:** Use a *user* API key, not an org key (`rl_org_...`). Org keys are not supported for individual user context.

If you need to override the auto-detected URL (e.g. you have multiple Runlayer Jira servers), set it explicitly:

```json
{
  "tabs": {
    "tickets": {
      "runlayerUrl": "https://<your-org>.runlayer.com/api/v1/proxy/<uuid>/mcp"
    }
  }
}
```

#### Filtering

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `excludeProjects` | string | `null` | Comma-separated project keys to hide (e.g. `"USPUDU, BBO"`) |
| `pillStatuses` | string | `"Backlog, Acceptance"` | Comma-separated Jira statuses that get an opt-in filter pill instead of appearing in the default view |

`excludeProjects` adds an `AND project NOT IN (...)` clause to the ticket query, so tickets from those projects never appear. Example — hide two noisy projects:

```json
{
  "tabs": {
    "tickets": {
      "excludeProjects": "USPUDU, BBO"
    }
  }
}
```

`pillStatuses` keeps parking-lot statuses out of the way. Tickets in a listed status are left out of the default **Active** view; a pill with a count (e.g. `Backlog (12)`) appears for each listed status that at least one ticket has, and clicking it shows only that status. Names are matched case-insensitively and a name no ticket carries renders nothing, so the list is safe to share across teams with different workflows. The status dropdown lists the remaining statuses, and **Active** in it returns to the default view. Tickets already resolved (Done category) are excluded by the query itself, so they never reach the pills. Set `pillStatuses` to `null` to turn pills off. Example — add an Icebox pill:

```json
{
  "tabs": {
    "tickets": {
      "pillStatuses": "Backlog, Acceptance, Icebox"
    }
  }
}
```

Editable in the settings UI. The exclusion clause is AND-joined onto the base query; if you also set a custom `jql` that uses a top-level `OR`, wrap it in parentheses yourself so the exclusion binds correctly.

#### Sweep tickets

The **Sweep tickets** button runs the `ticket-sweep` skill in the background (a headless `claude -p` run, no workspace opened), then lists the moves it proposes in a popup. Nothing changes in Jira until you click **Apply**, which runs the moves you kept ticked in the background and shows what changed. The run uses the `mcpproxy` Jira tools and `gh`.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `sweepProject` | string | `null` | Jira project key to limit the sweep to. `null` sweeps every project you have tickets in |
| `sweepMergedStatus` | string | `"Done"` | Status a ticket moves to once its PR has merged. Teams with a QA or acceptance step usually set that status here |
| `sweepLabel` | string | `null` | Label added to every ticket the sweep moves. `null` adds none |
| `sweepRequireAcceptance` | boolean | `false` | When `true`, a ticket only moves to the merged status if its description has a non-empty `## Verification steps` section (a legacy `## Acceptance` section also counts) saying how to verify the change. The auto-generated line under the heading does not count as content. Tickets without one are listed as needing acceptance guidance and are not moved |

Example — send merged tickets to Acceptance and tag them:

```json
{
  "tabs": {
    "tickets": {
      "sweepProject": "ABC",
      "sweepMergedStatus": "Acceptance",
      "sweepLabel": "automated"
    }
  }
}
```

These fields are editable in the settings UI.

If auto-detection fails for cmux (required for the dashboard itself), the server exits with a clear message telling you which config field to set.

## Integrations

Integrations are consent-gated optional features that change state outside this app's own footprint — they are **not** part of `config.json`. There's no field for them here, no `configVersion` bump when one is added, and no `config.shape.json` change: enabling/disabling happens entirely through Settings → Integrations, and status shown there is always read live from the actual system state, never cached.

| Integration | What it does | Scripts |
|-------------|---------------|---------|
| Worktree indicator hook | Registers a Claude Code `PostToolUse` hook (`EnterWorktree`/`ExitWorktree`) so the worktree pill stays accurate when an agent enters a worktree mid-session | `bin/install-worktree-hook.sh` / `bin/uninstall-worktree-hook.sh` |
| Plugin auto-update | Sets `autoUpdate` on the `agent-triage` marketplace so Claude Code keeps the plugin's skills current instead of leaving them at the commit they were installed from | `bin/install-plugin-autoupdate.sh` / `bin/uninstall-plugin-autoupdate.sh` |

Removing an integration's effect is either toggling it off in Settings, or running its uninstall script directly — both do the same thing.
