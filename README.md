# Agent Triage

A live dashboard for monitoring parallel Claude Code agents running in [cmux](https://cmux.dev). See all your workspaces at a glance, track Claude Loop tasks, and monitor PR and ticket status — without switching contexts.

<img width="2448" height="1056" alt="image" src="https://github.com/user-attachments/assets/b5879792-a712-4c22-adac-e9db985aabf2" />


## Prerequisites

- macOS
- [cmux](https://cmux.dev) installed and running
- Node.js 20+
- [`gh` CLI](https://cli.github.com/) authenticated (for Pull Requests tab)
- **Google Chrome**, with Automation permission granted to the terminal/process running the server — clicking a PR/ticket link or deploy dot drives Chrome via AppleScript to open it in a dedicated window. Without Chrome or that permission, links fall back to `window.open()` in whatever browser the dashboard itself is running in.

## Setup

```bash
git clone https://github.com/bsebben/agent-triage.git agent-triage
cd agent-triage
npm install
cp config.example.json config.json
bin/install.sh   # auto-start when cmux launches
npm start        # start now (first time only)
```

After install, the server starts automatically in a dedicated cmux workspace every time cmux launches — no manual `npm start` needed.

## Recommended Layout

Run Agent Triage on the **left**, cmux on the **right**, with the cmux sidebar hidden. The dashboard is your control plane — cmux is where you go for deep work on a specific agent.

**Hide the cmux sidebar:** in cmux, right-click the sidebar toggle and set it to auto-hide, or drag the divider fully closed. The dashboard replaces the sidebar as your agent overview.

### Go further: install as a PWA

A PWA (Progressive Web App) is a website installed as a standalone app — it opens in its own window with no browser tab bar or address bar, making it feel like a native app. This gives Agent Triage a clean, minimal look with no browser chrome cluttering the view.

To install:

1. Open `http://localhost:7777` in Chrome
2. Three-dot menu → **Cast, save, and share** → **Install page as app...**
3. Click Install

To reopen: search **"Agent Triage"** in Spotlight, find it in Launchpad, or pin it to your Dock.

### Go further: fullscreen split (macOS)

For a completely immersive setup with no desktop visible:

1. Open both Agent Triage (PWA) and cmux
2. On the Agent Triage window, long-press the green traffic light button → **Tile Window to Left of Screen**
3. Pick cmux as the right-side app

Both apps fill the entire display. Switch to this Space with a three-finger swipe or Mission Control. Use [Rectangle](https://rectangleapp.com/) if you prefer non-fullscreen tiling.

## Upgrading

The dashboard checks for updates automatically every 30 minutes. When a new version is available, an indicator appears in the header — click it to see what changed and apply the update in place.

To update manually:

```bash
git pull
bin/install.sh   # safe to re-run, idempotent
```

## Tabs

| Tab | What it shows |
|-----|---------------|
| **Workspaces** | All cmux agent workspaces. Click to focus, dismiss, or close. |
| **Loops** | Long-running Claude Loop tasks with schedule, run count, and status. |
| **Pull Requests** | Your open PRs (authored by or assigned to you) with CI status and incoming review requests, grouped by repo. PRs in the same GitHub stack are boxed together in stack order, with the base PR at the bottom above the branch the stack merges into. |
| **Tickets** | Your assigned Jira tickets grouped by parent story. Auto-detected at startup. |
| **Tasks** | Persistent todo list that survives server restarts. Disabled by default — enable in `config.json`. |

## Features

### Session refresh

Each Workspaces card for a Claude Code session has a refresh button (&#x21bb;). Click it to restart the Claude Code session in that workspace — the dashboard kills the running Claude process and respawns it in place, preserving the session. Use it when a session gets stuck or you want a clean restart without leaving the dashboard.

Every refresh is followed by a short prompt asking the resumed session to pick its work back up if it had any, so killing a session mid-task doesn't quietly abandon whatever it was doing. It's sent unconditionally rather than detected from the outside — the session itself, with its actual conversation context, is a better judge of whether it had unfinished work than anything the dashboard could infer from the pane. An idle session just answers that there's nothing to continue.

The relaunch also replays the permission flags the session was started with (`--dangerously-skip-permissions`, `--permission-mode <mode>`), so a bypass session doesn't quietly come back in default mode — and **Refresh All** keeps each session in its own mode rather than levelling them all. The flags are read from the live process's own arguments, which bounds what can be replayed in two ways: a mode switched inside the session (shift+tab) isn't visible from the outside, and a session whose Claude process has already exited has no arguments left to read — refreshing either one relaunches in default mode.

### Shift-click danger mode

Hold **Shift** when clicking an action (starting a new session, refreshing a session, or a PR/ticket action) to spawn the Claude session with `--dangerously-skip-permissions`. While Shift is held, the buttons turn red as a visual warning that the next click will run in danger mode. On a refresh, Shift is an escalation on top of the session's own mode — a plain click never escalates.

### Opening links

Clicking a PR/ticket title, the parent-key chip, a "more →" link, or a Buildkite deploy dot drives **Google Chrome** via AppleScript to open the link in its own dedicated window, separate from wherever you clicked from — so it never dumps new tabs into whatever window you happen to be using. Cmd/ctrl/shift/opt-click bypass this and use the browser's native new-tab/new-window behavior instead. Requires Chrome and macOS Automation permission for the terminal/process running the server; without it, links fall back to opening in the dashboard's own browser window.

### Worktree indicator

Workspace groups are keyed by repo, so a repo's main checkout and all its git worktrees share one group instead of appearing as unrelated siblings. A card whose pane is in a linked worktree shows a small pill with the worktree's name (hover for the full paths); the main checkout's own card shows no pill.

This is detected from the pane's working directory, which only reliably tracks a worktree the pane was *opened* into (directly, or via `cd` before launching an agent). An agent that calls `EnterWorktree` and moves in place, without the pane's directory ever changing, won't show the pill — the card falls back to showing the main repo, silently rather than incorrectly.

To close that gap, enable **Worktree indicator hook** under Settings → Integrations. It registers a `PostToolUse` hook (`EnterWorktree`/`ExitWorktree`) in `~/.claude/settings.json` that reports the new directory directly to cmux, so the card stays accurate even when an agent enters a worktree mid-session. It's additive — merges into your existing hooks rather than overwriting them — and off by default; enabling it shows exactly what it does and what it touches before you confirm. Deliberately scoped to the top-level interactive session: a Task-tool subagent that enters a worktree on its own doesn't affect the parent workspace's card. Disabling it in Settings rolls the change back the same way. Requires `jq`. `bin/install-worktree-hook.sh`/`bin/uninstall-worktree-hook.sh` remain directly runnable too, for scripting — the Settings toggle just shells out to the same scripts, so there's one source of truth either way. If you move or delete this checkout after enabling, re-enable it — the hook command points at a path inside it.

**Best practice:** `cd` is only reliably tracked before a session starts (open the pane there, or `cd` before launching the agent) — treat it as a launch-time decision, not a mid-session one. Once a session is running, use `EnterWorktree`/`ExitWorktree` to switch worktrees, not `cd`. A `cd` run through the agent's shell tool only moves that tool's own subprocess; it doesn't relocate the session's actual working context (file resolution, memory/plans, and worktree registration all stay where they were), so the dashboard correctly ignores it rather than showing a move that didn't really happen. If the goal is working in a different, unrelated directory rather than isolating within the same repo, open a new pane or session there instead of asking a running one to relocate.

### Autopilot, Discuss It, Explain it and the skill marketplace

On your own open PRs, the action drawer offers **Autopilot**, which starts the `pr-steward` skill in a new session. The skill watches the PR for up to 24 hours: it fixes CI failures that trace to your diff, resolves mechanical merge conflicts, addresses blocker and major review findings it's confident about, pushes, replies on the threads, and asks you when something is ambiguous. It never merges and never marks a PR ready for review.

On any PR, **Discuss It** starts the `pr-discuss` skill: a quick status (state, CI, reviews, recent activity, your role), then a conversation about whatever you want to ask. It doesn't change anything unless you ask.

On any PR, **Explain it** starts the `pr-explain` skill: a short briefing to start a review from, covering what the PR does, why, how, its impact, whether the description matches the diff, and the evidence it works.

These skills ship in the `agent-triage` plugin of this repo's own marketplace (`.claude-plugin/marketplace.json`, plugins under `plugins/`), along with `triage-tasks`, which manages the Tasks tab's list from any Claude Code session (`/agent-triage:triage-tasks`), and `ticket-sweep` (`/agent-triage:ticket-sweep`), which compares your open Jira tickets with your GitHub PRs, lists the ones whose status is out of step (for example In Progress with a non-draft PR open, or a merged PR on a ticket that hasn't moved), and moves the ones you approve. It needs a Jira integration available in the session and never changes a PR. The Tickets tab has a **Sweep tickets** button that runs it in the background and shows the proposed moves in a popup; **Apply** then performs the ones you keep (see `CONFIG.md` for the project, merged-status and label settings). The first time you click Autopilot, Discuss It or Explain it without the plugin installed, a dialog offers to install it by running:

```bash
claude plugin marketplace add bsebben/agent-triage
claude plugin install agent-triage@agent-triage
```

Claude Code caches an installed plugin at the commit it was installed from and doesn't refresh it on its own, so a plugin installed before a skill was added won't have it. When that's the case, the dialog offers to update instead, by running:

```bash
claude plugin marketplace update agent-triage
claude plugin update agent-triage@agent-triage
```

To skip the manual update step, enable **Plugin auto-update** under Settings → Integrations. It sets `autoUpdate: true` on the `agent-triage` marketplace in `~/.claude/settings.json` (the field the `/plugin` Marketplaces toggle writes), so Claude Code refreshes the plugin in the background after startup. It copies the marketplace's source from Claude Code's own record if settings don't have it yet, and needs the marketplace added first. If you added the marketplace from a local checkout, updates come from whatever branch that checkout has open. Requires `jq`.

Click the action again once it's installed; new sessions pick the plugin up, and a session that was already open needs `/reload-plugins`. List your approval-gate checks (ones that go red until a code owner approves, which the skill should never try to fix) in `gates.txt` inside the plugin's data directory (`~/.claude/plugins/data/<plugin id>/`), one glob per line; it survives updates. Set `AGENT_TRIAGE_MARKETPLACE_SOURCE` to a local checkout path to test unpublished plugin changes.

Any action can use the same dialog for its own skill: add the plugin under `plugins/`, list it in the marketplace manifest and `src/skills.js`, and give the action `requires: "<skill id>"`.

## Tips for cmux

Small cmux settings that pair well with the dashboard. These are cmux features, not Agent Triage's, and the examples were checked on cmux 0.65 — each tip notes the version it needs, and `cmux version` shows yours.

### Jump back to the workspace you just left

The dashboard is great for jumping *to* an agent; cmux's focus history gets you back.

- **Cmd+[** and **Cmd+]** (cmux 0.64.21+) move back and forward through recently focused workspaces, like a browser's back and forward buttons. Inside a cmux browser pane the same keys drive that page's history instead.
- **Focus Last** (`focusHistoryLast`, cmux 0.65.0+) toggles between the current workspace and the one before it, which is what you want when flipping between two agents. It has no default shortcut. Bind one in `~/.config/cmux/cmux.json`:

  ```json
  {
    "shortcuts": {
      "bindings": {
        "focusHistoryLast": "cmd+;"
      }
    }
  }
  ```

- History covers workspaces only by default. Set `app.focusHistoryIncludesPanesAndTabs` to `true` to include panes and tabs.

After editing, run `cmux config doctor` to check the file and `cmux reload-config` to apply it without restarting cmux.

### Back and forward with your mouse buttons

cmux shortcuts are keyboard-only, so there's no native mouse binding. Any tool that maps mouse buttons to keystrokes can supply one: map your mouse's back button to **Cmd+[** and forward to **Cmd+]** (or to your Focus Last shortcut), limited to cmux if the tool supports per-app rules. [Karabiner-Elements](https://karabiner-elements.pqrs.org/), BetterMouse, and most mice's own software can do this.

Remapping tools often ignore a mouse until you enable it for that device. In Karabiner-Elements, turn on **Modify events** for your mouse under Settings → Devices, or the rule never fires. Vendor software such as Logitech Options+ can also claim the side buttons before another tool sees them, so check there if they do nothing.

This only works while cmux is the frontmost app. The dashboard is a browser page, where those buttons already mean back and forward, so they keep that meaning there.

## Configuration

Open the Settings panel in the dashboard to customize config, view live server logs, manage plugin settings, and enable/disable integrations — no file editing required.

## Development

If the server is already running, just make changes and refresh the browser — there's no build step. The server auto-reloads on backend file changes.

```bash
npm test       # Run tests
```
