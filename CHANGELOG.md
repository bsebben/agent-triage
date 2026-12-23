# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.97.1] - 2026-12-23

### Fixed

- The Recent menu on the Workspaces tab now opens on top of the pinned pills and their popover instead of behind them.

## [1.97.0] - 2026-12-22

### Added

- `tabs.pulls.ignoredChecks` lists checks to leave out of a PR's CI status in the Pull Requests tab, so an approval gate waiting on a review no longer shows as failing CI. Empty by default; edit it in Settings or `config.json`.

## [1.96.0] - 2026-12-22

### Changed

- Pinned repos and workspaces now open in a popover under their pill. The open pill is highlighted, the other pills and the dashboard behind it are dimmed, and clicking outside or pressing Esc closes it. Only one opens at a time.

## [1.95.0] - 2026-12-21

### Changed

- Stacks in the Pull Requests tab now read bottom-up: the base PR is the last row, and the branch the stack merges into is labeled below it.

### Fixed

- Stacked PR rows no longer shift out of their columns when the Pull Requests tab is wide.

## [1.94.0] - 2026-12-21

### Added

- PRs that belong to the same GitHub stack are now boxed together in the Pull Requests tab, in stack order, with numbered layers. A stacked PR with no other layer in the list keeps its "1 of 3" pill.

## [1.93.0] - 2026-12-18

### Added

- Pinned workspace pills, and pinned repo group pills, show a dot when a workspace is waiting on you: its agent finished or asked something while you weren't in it. The dot clears when you click the pill or select the workspace in cmux, and comes back the next time the agent stops while you're away. A group pill's dot is on while any of its workspaces is waiting.

## [1.92.0] - 2026-12-18

### Changed

- Pin a repo from its group header in the Workspaces list instead of from a workspace card. The folder icon on cards is gone; hover a group header or a Recent menu row and use its pin button, which also works for a repo with no open workspaces. Groups that are not git repos have no pin button.

## [1.91.0] - 2026-12-18

### Added

- Pin a repo to collapse all of its workspaces into one group pill in the pinned strip. A pinned repo with no open workspaces stays on the strip, and expanding it offers New Session and New Terminal buttons for that repo.

## [1.90.0] - 2026-12-18

### Changed

- The dashboard host workspace is no longer a group in the Workspaces list. It is an "Agent Triage Host" button at the bottom right, opposite the Dismissed drawer, that focuses the host workspace in cmux.

## [1.88.2] - 2026-12-17

### Changed

- "Suggest a stack" now submits a comment review instead of a plain comment, so the PR drops off your review list until the author re-requests your review.

## [1.88.1] - 2026-12-17

### Fixed

- The PR steward's status table is capped at 80 columns when piped, with long cells wrapped. `status.sh` takes `--width`, `--plain` (ASCII borders and marks) and `--rich`.
- The PR steward skill now tells the agent to paste the status table itself, never its own text summary of it, and to restate every watcher event in its own reply, since tool output and Monitor notifications are not shown in the window.

## [1.89.0] - 2026-12-18

### Changed

- `pr-explain` now shows its briefing as an HTML page in a cmux browser pane beside the session instead of printing it, and keeps the PR in context for follow-up questions. `--inline` prints it in the terminal as before, and `--dispatch` runs it in a new cmux workspace.

## [1.88.0] - 2026-12-16

### Changed

- The Dismissed section is now a drawer docked to the bottom of the Workspaces tab. It starts collapsed, scrolls when open, and collapses when you click outside it.

## [1.87.0] - 2026-12-15

### Added

- Pinned workspaces: a "pin" action on workspace cards (including those in the Dismissed drawer) moves a long-lived workspace into a "Pinned" strip at the top of the Workspaces tab. Each pinned workspace is a pill that focuses it in cmux; only the one you're currently in opens into its card. Pinned workspaces stay out of the pending counts and session limit, and "unpin" returns one to its group.

### Changed

- Recent directories moved out of the workspace list into a "Recent" dropdown in the toolbar, with New Session and New Terminal buttons per directory. It closes when you click elsewhere.
- The default for `maxRecentGroups` is now 8 (was 4). Existing `config.json` values are unchanged.
- Dismissed workspaces are now compact, non-clickable rows (age, restore and close only) styled like the old Recent directories rows. Pin, dismiss, restore and close are icons with hover text instead of text links.

## [1.86.0] - 2026-12-10

### Added

- A "Suggest a stack" action in the PR drawer for Reviews PRs that target a non-default branch without being in a stack. It shows the comment text, asks for confirmation, then posts it with `gh`. The text comes from the new `tabs.pulls.offBaseComment` setting (or `OFF_BASE_COMMENT`); the action stays hidden until one is set.

## [1.85.0] - 2026-12-10

### Changed

- A group's "New Session" and "New Terminal" buttons now start in the repo root instead of in whichever worktree one of its workspaces is using.
- The new-session dialog is headed "New Session" and shows the full directory path beneath it, instead of the directory's last path segment.

## [1.84.1] - 2026-12-10

### Changed

- The ticket sweep's `--require-acceptance` check now looks for a `## Verification steps` section, still accepting a legacy `## Acceptance` one. The horizontal rule and auto-generated line under the heading don't count as content. The flag and the `sweepRequireAcceptance` setting keep their names.

## [1.84.0] - 2026-12-10

### Added

- Merged pull requests show a short days-since-merge indicator (`3d`, or `<1d` for same-day merges) next to the deploy dots, with the full wording on hover.

## [1.83.0] - 2026-12-10

### Added

- Pull request rows show a stack icon with "N of M" for PRs in a GitHub stack, so you can see which layer you are looking at. A PR that targets a non-default base branch without being in a stack gets a "base!" pill instead, with the base branch in its hover text.

## [1.82.0] - 2026-12-10

### Added

- `tabs.tickets.sweepRequireAcceptance` (default `false`, config migration to configVersion 5). When on, the ticket sweep only moves a ticket to the merged status if its description has a non-empty `## Acceptance` section. Tickets without one appear under "Needs acceptance guidance" and are not moved. The gate follows `sweepMergedStatus`, so it works for `Done` as well as a QA or acceptance status.
- Sweep moves now list every PR matched to the ticket and can carry a note when the PRs may not fully deliver it.

## [1.81.0] - 2026-12-10

### Changed

- Starting a ticket sweep now shows a short auto-dismissing toast instead of opening a progress dialog. The results popup still opens on its own when the sweep finishes, and an in-flight or unreviewed sweep still reopens the dialog.

## [1.80.0] - 2026-12-10

### Added

- PR Steward's status block now shows a `Needs manual retry` line with a short link to the build when the steward judged a failing Buildkite build flaky, says the steward can't retry it, and, when `BUILDKITE_API_TOKEN` is set, names jobs stuck in `waiting` behind the failure. A build judged a real failure shows as being fixed, with no retry request, and one not yet analysed is shown as such. The steward records each verdict with the new `record-verdict.sh`, which expires entries after 24 hours, and the skill's "CI failures" step now surfaces the retry request instead of silently skipping it.

## [1.79.1] - 2026-12-10

### Changed

- PR Steward's "Update from base" step now says which conflicts to resolve on its own (version lines, changelog entries, lockfiles, imports, independent additions) and which to stop and ask about (anything touching logic or behavior). It resolves with `Edit` and `npm version` instead of `git checkout --theirs`, so a version or changelog collision is fixed without a permission prompt, verifies the result against the base before pushing, and notes which git calls need the sandbox off.

## [1.79.0] - 2026-12-10

### Added

- A **Plugin auto-update** integration in Settings, which sets `autoUpdate` on the `agent-triage` marketplace so Claude Code keeps the plugin's skills current instead of leaving them at the commit they were installed from. Enabling it asks for confirmation first, and disabling it removes only that field.

## [1.78.2] - 2026-12-10

### Fixed

- Refreshing a session now resumes it instead of starting a fresh one when Claude's exit line carries extra flags such as `--settings <file>`. The full resume line is captured and replayed as printed.

## [1.78.1] - 2026-12-10

### Changed

- The PR Steward watcher is now started as a plain `bash watch.sh ...` command, with the gates file passed as a fifth argument instead of a leading environment variable, so a single sandbox exclusion for the script can match it.

## [1.78.0] - 2026-12-10

### Added

- PR Steward now prints a status table while it works: auto-merge, draft state, whether the repo requires an up-to-date branch and whether the branch is, CI counts, approval and unresolved bot threads, each with a status mark, plus what is left. When nothing is left for the steward to do it prints a GOOD TO GO banner listing what still waits on you. Only Blocker and Major bot threads block it; Minor ones and open human threads do not. Auto-merge is shown as plain state, and a behind branch is only the steward's job to update when auto-merge is on and the repo requires an up-to-date branch.

## [1.77.0] - 2026-12-09

### Added

- New Session buttons on the Workspaces tab now open a prompt overlay. Type a starting prompt and press Enter to start the session with it, or press Enter on an empty box to start without one. Shift+Enter adds a new line, and shift-clicking the button pre-ticks the dangerous option.

## [1.76.1] - 2026-12-08

### Fixed

- Refresh All on the Workspaces tab no longer fails with "Polling rate limited for this connection". Concurrent `system.top` calls now share one request and retry with backoff, and a failed session keeps its workspace ID in the results.

## [1.76.0] - 2026-12-08

### Added

- The PR steward now handles repos that only merge up-to-date branches: when auto-merge is already on and the branch is behind, it updates the branch so the PR can merge, and otherwise leaves a behind branch alone. Which repos require this is cached in `repo-policy.json` next to `gates.txt`. The watcher emits a new `AUTOMERGE` event when auto-merge is turned on.

### Changed

- The PR steward never opens a new cmux workspace, pane or session; it loops in the session it was started from. It also never turns auto-merge on or off.

## [1.75.3] - 2026-12-08

### Changed

- The Pulls tab now reads each PR's newest 10 review threads instead of the oldest 10, so a still-open thread on a long PR is far less likely to hide behind a muted 0+ after the older ones were resolved.

## [1.75.2] - 2026-12-08

### Fixed

- The Tickets tab's **Refresh** button no longer covers **Sweep tickets**; the two sit side by side in the filter bar whatever the Refresh label says.

## [1.75.1] - 2026-12-07

### Fixed

- A PR with more review threads than the Pulls tab fetches no longer shows a human reviewer icon with a muted 0+ when only bots started those threads; the 0+ marker now appears only on the group (people or bots) that started at least one of the fetched threads.

## [1.75.0] - 2026-12-07

### Changed

- Draft PRs in the Pulls tab are dimmed so ready PRs stand out; they brighten when you hover over them.

## [1.74.1] - 2026-12-03

### Fixed

- Actions that need a bundled skill (Explain it, Discuss it, Autopilot and the rest) close the action drawer as soon as you click, instead of waiting several seconds for the skill-installed check. The workspace still starts once the check passes, and the install dialog still appears if the skill is missing.

## [1.74.0] - 2026-12-03

### Added

- **Sweep tickets** button on the Tickets tab. It runs the `ticket-sweep` skill in the background and opens a popup listing the proposed status moves; nothing changes in Jira until you click **Apply**, which runs the moves you kept ticked in the background and shows what changed. The button and the popup show a spinner while a sweep runs, the popup reopens by itself if you closed it when the run finishes, and a sweep can't be started twice at once. If the skill isn't installed yet, the usual install dialog appears first.
- `ticket-sweep` skill in the agent-triage plugin: compares your open Jira tickets with your PRs, proposes status moves (In Progress to In Review for non-draft PRs, merged PRs to the post-merge status), flags stories with unfinished subtasks, and applies the moves and an optional bulk label once you approve. `--mode preview` and `--mode apply` run it non-interactively and return JSON.
- `tabs.tickets.sweepProject`, `sweepMergedStatus` (default `"Done"`) and `sweepLabel` config fields for the sweep, with a config migration (configVersion 4).

### Changed

- The skill install and update dialog is titled after the Agent Triage plugin ("Update the Agent Triage plugin?") instead of the one skill that triggered it, and lists every skill the install or update adds.

## [1.73.0] - 2026-12-02

### Added

- **pr-discuss** skill in the `agent-triage` plugin gives a quick status on a PR and then talks it through, and can also be run from any Claude Code session as `/agent-triage:pr-discuss <PR>`.

### Changed

- The **Discuss It** PR action now starts the pr-discuss skill and, like Autopilot and Explain it, offers to install the plugin when it's missing.

### Removed

- The **Status update** PR action. Discuss It opens with the same status summary.

## [1.72.0] - 2026-12-02

### Added

- **Pending only** toggle on the Reviews sub-tab, on by default. Turn it off to also see open PRs you've already reviewed or are no longer requested on, each marked with a small "You" pill.

### Changed

- Turning the Reviews filter off now shows the PRs you were requested on or have reviewed, not every PR routed to one of your teams. The team-wide review list is gone.

### Fixed

- PRs you've already reviewed no longer linger in the Reviews tab and nav badge. GitHub's search keeps returning them for a while after your review, so each PR's own review-request list now decides what's still pending.

## [1.71.0] - 2026-12-01

### Added

- **pr-explain** skill in the `agent-triage` plugin carries the Explain it briefing, so it can also be run from any Claude Code session as `/agent-triage:pr-explain <PR>`.

### Changed

- The **Explain it** PR action now starts the pr-explain skill and, like Autopilot, offers to install the plugin when it's missing.
- Skill-backed actions check that the installed `agent-triage` plugin actually ships the skill, and offer to update a plugin installed before it existed (such as a 1.70.0 install, which has no pr-explain). To update by hand: `claude plugin marketplace update agent-triage` then `claude plugin update agent-triage@agent-triage`.
- The **triage-tasks** skill moved into the `agent-triage` plugin and is now invoked as `/agent-triage:triage-tasks`. Re-running `bin/install.sh` removes the old `~/.claude/commands` link to it, which no longer resolves.

## [1.70.0] - 2026-11-30

### Added

- **Skill marketplace**: this repo is now a Claude Code plugin marketplace (`agent-triage`), and its `agent-triage` plugin carries the dashboard's skills, starting with `pr-steward`. It watches an open PR and fixes CI failures, resolves mechanical conflicts, and addresses blocker and major review findings, then keeps monitoring. It never merges or marks a PR ready. Your approval-gate list lives in `gates.txt` in the plugin's data directory, which survives plugin updates.
- **Required-skill dialog**: any action can declare `requires: "<skill>"`. If the skill isn't installed, clicking the action opens a dialog whose Install button runs the `claude plugin` commands for you (with copy-paste commands if that fails). Status comes from `claude plugin list --json`.
- **Autopilot** PR action, offered on your own PRs, starts the pr-steward skill on the PR. Hovering it lists what it does and what it never does.

### Removed

- The separate Fix CI, Update from main and Address review comments PR actions, replaced by Autopilot.

## [1.69.1] - 2026-11-30

### Fixed

- On a narrow panel, Merged tab PR cards now fill the full width like the other PR cards: the title expands to fill the space and the action button stays pinned to the right edge, whether or not the card has a workspace pill.

## [1.69.0] - 2026-11-23

### Changed

- Workspace cards now take their status from cmux's live Claude state instead of the latest notification. Four statuses remain: **permission** (needs an approval or answer), **idle** (the agent has stopped, so it's your turn), **running**, and **terminal**. A finished session no longer flips to "waiting" a minute after it completes, and a card no longer keeps a stale status once its agent exits or starts working again.
- A session with a background subagent still working shows as running, not idle.
- A running card no longer shows the agent's previous reply. The header count of cards waiting on you now counts permission and idle cards.

### Fixed

- Claude sessions that report only through Claude Code's own `program_status` tag, such as a cloud session, show as agents instead of plain terminals.
- A dismissed card comes back when its agent finishes or asks for approval, even if cmux sends no notification for it.

### Removed

- The `waiting`, `completion`, `error` and `unknown` card statuses. `waiting` and `completion` are now idle; `error` and `unknown` were never produced in practice.

## [1.68.0] - 2026-11-23

### Changed

- "Explain it" now writes a review-starter briefing for someone new to the codebase: what the PR does, why, and how; its impact; whether the description matches the code; and what evidence shows it works (manual testing, tests, CI). Unusual terms are defined, and the linked ticket and its parent story are read for context. The output aims for one screen.

## [1.67.9] - 2026-11-20

### Changed

- Closing a Claude session that is idle no longer asks "Close it anyway?". The confirm still appears when the session is running, waiting for input, has a background process, or when anything else in the workspace is running. Work an idle session runs inside Claude itself, such as a background agent, can't be detected, so it is closed without asking.

## [1.67.8] - 2026-11-20

### Changed

- README "Tips for cmux": notes the cmux version each focus-history tip needs, uses `cmux config doctor` (available across the supported range), and warns that remapping tools such as Karabiner-Elements ignore a mouse until it is enabled for that device.

## [1.67.7] - 2026-11-20

### Fixed

- A workspace running a Claude session no longer flips to a plain terminal card for a poll or two when cmux briefly drops its `claude_code` tag (as cmux 0.65 does); it stays an agent for 15 seconds after the tag was last seen.

## [1.67.6] - 2026-11-20

### Fixed

- Closing a workspace that has a running process (which cmux 0.65 refuses to close) no longer hides the card and then brings it back: the card stays until cmux has actually closed it, you're asked to confirm closing anyway, and any other failure shows an error instead of failing silently.

## [1.67.5] - 2026-11-20

### Changed

- Raised the minimum supported cmux version to 0.64.10, the first release with batch `reorder-workspaces --order` and `workspace.reordered` events that tab-order sync relies on; older installs now see the "too old" update pill.

## [1.67.4] - 2026-11-20

### Added

- README "Tips for cmux" section: jumping back and forth through cmux's focus history, binding Focus Last, and mapping mouse back/forward buttons to those shortcuts.

## [1.67.3] - 2026-11-18

### Changed

- Raised the supported cmux version range to 0.65.2.2 (from 0.64.22), and the update pill recommends that release. Tested with the dashboard running on cmux 0.65.2; the one regression found there (duplicate cards from paired notifications) was fixed in 1.67.1.
- The supported range's max is now the single source for the update pill's download and release links, replacing the separate recommended-release constant from 1.67.2.

### Added

- cmux versions with a fourth component (hotfix releases such as `0.65.2.2`) are parsed and compared correctly; a missing fourth part counts as 0.

## [1.67.2] - 2026-11-18

### Changed

- The cmux update pill's download and release links now come from an exact release tag instead of the supported range's maximum, so a hotfix release such as `0.65.2.2` can be recommended while the range stays three-part.

## [1.67.1] - 2026-11-18

### Fixed

- A workspace no longer shows two cards when cmux holds both a "completed" and a newer "waiting" notification for it (as cmux 0.65 does); the card follows the newest notification and keeps the completed reply's text.

## [1.67.0] - 2026-11-17

### Added

- Holding Shift turns the workspace button on pull request and ticket rows into a red "close workspace" button, so a workspace can be closed in one click without focusing it first.

## [1.66.2] - 2026-11-09

### Fixed

- A pull request's status icon shows comments only when it lacks its required approvals and has an unresolved thread from someone who has not approved; otherwise it shows the open icon.

## [1.66.1] - 2026-11-09

### Fixed

- The Mine tab on Pull Requests always lists draft PRs last, even when their CI is failing, with open PRs directly above them.
- Ready-to-merge PRs now sort to the very top of the Mine tab.

## [1.66.0] - 2026-11-03

### Added

- A green pill on the Pull Requests tab badge, left of the others, counts your PRs that are ready to merge.
- PRs in repos behind a Trunk merge queue count as ready when approved with passing CI, since GitHub reports them as blocked until they are submitted to the queue.

### Changed

- PRs that are ready to merge no longer count toward the blue "needs action" pill.
- Tabs use tighter spacing and wrap onto a second row instead of overflowing the header.

## [1.65.0] - 2026-10-23

### Added

- Your PRs in the Mine tab get a light green background when GitHub reports them ready to merge.

## [1.64.1] - 2026-10-22

### Changed

- The workspace pill on PR and ticket rows now reads "workspace" instead of the full workspace title, which moves to the tooltip.

## [1.64.0] - 2026-10-22

### Added

- PR rows in the Pulls tab and ticket rows in the Tickets tab show a pill for the workspace working on them; clicking it switches to that workspace and brings cmux to the front.

## [1.63.1] - 2026-10-21

### Changed

- The Pulls tab shows the PR author on the left, next to the PR number, instead of in a right-hand column.

## [1.63.0] - 2026-10-20

### Changed

- The Pulls tab's Mine and Merged lists now include PRs assigned to you, not just ones you authored, so PRs you took over from someone else show up.

## [1.62.1] - 2026-10-20

### Removed

- Synthetic demo pull requests and tickets that were shown above the real ones on the Pulls and Tickets tabs.

## [1.62.0] - 2026-10-20

### Added

- Pull request rows show separate person and bot groups with unresolved-thread counts (capped at `9+`), approvals, and changes-requested, so human feedback stands out and bot noise recedes. Bots are detected from GitHub's account type; your own reviews and threads you or the PR author started are left out.

### Changed

- The Pulls tab status and CI columns use icons instead of text, with the status name as a tooltip, and a PR with requested changes gets its own status icon. Pull request and ticket rows are cards with a gap between them, and narrow panels move the PR number, reviewer pills, and a labelled CI pill to a second line under the title.

## [1.61.0] - 2026-10-19

### Added

- Workspace cards show clickable pills, right-aligned, for the PR or ticket a session is about. Matches come from ticket keys and `PR #N` in the workspace title and git branch, and only link items already loaded in the Pulls or Tickets tab.

## [1.60.0] - 2026-10-14

### Added

- `tabs.tickets.pillStatuses` (default `"Backlog, Acceptance"`): statuses that get an opt-in filter pill with a count. A pill only appears when a ticket has that status, so it is safe across teams with different workflows. Existing configs are migrated automatically.

### Changed

- The Tickets tab's default view now leaves out the pill statuses, and the status dropdown's first option is **Active** (everything except pill statuses). The Backlog toggle is now one of the pills, and picking a pill or a dropdown status replaces the previous selection.

## [1.59.1] - 2026-10-08

### Changed

- Workspace renames from the card edit button and PR/ticket action dispatch now go through one shared rename path.

### Fixed

- Refreshing a session no longer renames its workspace. Refresh used to write Claude Code's live title back as a custom title, which froze the status glyph (e.g. `◐`) and stopped the workspace from picking up any title the session set afterward. It now leaves the title alone.

## [1.59.0] - 2026-10-07

### Changed

- Workspaces dispatched from the PR/ticket action drawer are now titled by the server (a short background Haiku call via `claude -p`) instead of instructing the dispatched session to rename itself, so the session no longer spends a turn or shows output on it. The placeholder name stays if title generation fails.

## [1.58.0] - 2026-10-01

### Added

- "Explain it" and "Update from main" actions in the PR action drawer. "Explain it" gives a plain-language, non-critical overview of the diff and offers a file-by-file walkthrough. "Update from main" resolves merge conflicts, auto-detecting rebase vs. merge main based on review state.
- Workspaces dispatched from the PR/ticket action drawer now get a descriptive name instead of showing just a bare number: an instant placeholder name (PR number + truncated title, or ticket key + truncated summary — plus the repo name, but only when no local checkout was found to resolve the workspace into) is set at creation, and the dispatched session is instructed to rename it to something it composes itself once it's read the task.

### Changed

- "Review the PR" and "Address review comments" PR actions no longer name a specific plugin/slash command — they describe the desired outcome generically so any installed review tool can pick them up, with a plain fallback when none is installed.

## [1.57.0] - 2026-09-28

### Added

- Status filter dropdown on the Tickets tab, alongside the existing Backlog toggle. Options come from the statuses actually present in the visible tickets, so "Backlog" is only offered when backlog tickets are shown, and the dropdown is hidden when there's only one status to pick from.

## [1.56.0] - 2026-09-21

### Added

- Refresh now sends a short "continue if you had unfinished work" prompt after the reload commands, so a restart doesn't quietly abandon work in flight. Sent unconditionally on every refresh — the session judges for itself whether it has anything to continue, rather than the dashboard guessing from the pane. If a reload leaves stray text in the input box the prompt is skipped rather than typed into it.

## [1.55.2] - 2026-09-16

### Fixed

- Refresh no longer skips `/reload-plugins` outright when SessionStart hooks (MCP healthchecks, git status) are still printing status lines right after resume. The 1.55.1 fix only waited for the screen to stop visibly changing, which can settle on a moment with no prompt row on screen at all — indistinguishable from a genuinely stuck box on a single read. Now polls for the box to actually go empty instead of judging it on one read.

## [1.55.1] - 2026-09-16

### Fixed

- Refresh no longer misreports `/reload-skills` as skipped due to "leftover text" when `/reload-plugins` actually succeeded. Real reload work (spawning MCP/LSP servers, re-registering plugin agents/hooks) can keep the screen changing for a bit after the box first reads back empty; the box-clear check now waits for the screen to genuinely settle first instead of judging it on a single read taken too early.

## [1.55.0] - 2026-09-16

### Changed

- Refresh now also submits `/reload-skills` after `/reload-plugins` in the resumed session, so skill changes take effect without a manual reload. Each command gets its own independent attempt as long as the input box is clear; if a command fails to submit and leaves stray text behind, the next one is skipped rather than typed into it, so a stuck dropdown can't cascade into a garbled, misleading command.

## [1.54.0] - 2026-09-15

### Added

- Pulls tab can flag aging PRs: set an optional SLA (in days) for the Mine/Reviews tabs and rows are tinted yellow/orange/red at 50%/75%/100% of that SLA, measured from when the PR was marked ready for review (draft PRs are never flagged). Defaults to 2 days for fresh installs; set `tabs.pulls.slaDays` to `null` to disable.

### Changed

- Mine and Reviews tabs now break ties within each status/CI group by age, oldest PR first, instead of GitHub's arbitrary ordering.

## [1.53.0] - 2026-09-10

### Fixed

- Refreshing a session now replays the permission flags it was launched with (`--dangerously-skip-permissions`, `--permission-mode <mode>`), so a bypass session no longer comes back silently in default mode — and Refresh All keeps each session in its own mode instead of levelling them all.
- The bypass pill on a workspace card no longer lights up for a session whose *prompt* happens to mention `--dangerously-skip-permissions`; flag detection now reads only the launch flags of the Claude process itself, and the pill and the refresh replay share one parser so they can't disagree.

### Changed

- Shift-click on a refresh is now an escalation on top of the session's own permission mode rather than the only way to keep bypass mode; a plain click never escalates a session that wasn't already bypassing.

## [1.52.1] - 2026-09-09

### Fixed

- Tickets tab retries a transient page fetch (timeouts, HTTP 5xx) up to three times before failing the poll, absorbing the occasional blip that used to drop a whole 3-minute refresh. Deterministic failures — rate limits, malformed JQL, auth and setup errors — still fail immediately, and a 90-second budget across the whole poll keeps a retry storm from freezing the tab.
- Tickets fetch errors now log the underlying stderr and exit/signal detail alongside the friendly summary — including attempts that a retry recovers from — so an intermittent timeout can actually be traced to its source.

## [1.52.0] - 2026-09-09

### Changed

- Pulls tab badge now shows two colour-coded pills instead of one number — your own PRs needing action (blue) and PRs where you're assigned directly as a reviewer (yellow). Each pill has its own tooltip, and a pill is hidden entirely when its count is zero.
- The badge no longer counts review requests routed to you only via a team. That search matches several hundred PRs against a 100-row fetch ceiling, so the old count was silently truncated and was dominated by PRs a teammate would pick up — it read as precise while being neither stable nor meaningful. Both pills are now exact.

### Fixed

- Tab tooltips open immediately instead of waiting on the browser's native `title` delay — and no longer fail to appear at all when a websocket update lands during the hover
- Pulls Tab section of CONFIG.md documents `orgFilter`, `deployStatus`, and `deployStatusUrl`, which were missing from its field table

## [1.51.1] - 2026-09-08

### Fixed

- Clicking a workspace card no longer hangs indefinitely when a cmux reply goes missing — RPC requests time out instead of pinning the queue, and the connection resets so later calls aren't stranded behind the lost one
- Dashboard notices a websocket that has gone silent (laptop sleep, VPN drop, network change) and reconnects instead of sitting on stale data forever — checked on a timer, on window focus, and when the network comes back
- Server pings websocket clients and terminates half-open ones so dead connections release their slot

### Changed

- A reconnect now detaches and closes the websocket it replaces, so a forced reconnect can't leave an orphaned socket holding a browser connection slot

## [1.51.0] - 2026-09-03

### Fixed

- The Reviews tab's "Assigned to me" list now comes from its own search for review requests addressed to you personally, so it is complete instead of a filter over an arbitrary slice of the much larger team-inclusive list.
- The Reviews poll no longer exceeds GitHub's per-request GraphQL execution budget. It had been failing on every poll, silently showing weeks-old data with no indication anything was wrong. Every PR search now pages through results in smaller requests (deduping PRs that repeat across pages when the result set shifts mid-fetch), the per-PR review lookup asks for a count rather than a list of reviews, and the per-PR review-request lookup is gone entirely.
- The Pulls tab badge now counts the "Assigned to me" list too, deduped by PR. A review request addressed to you personally that fell outside the team-inclusive list's row ceiling was visible in the default list but contributed nothing to the badge.
- Switching the Reviews tab's "Assigned to me" toggle now clears an author or status filter that the newly shown list doesn't contain, instead of leaving an empty list the filter dropdown couldn't clear.
- A poll that outruns its own interval no longer overlaps with the next one, which could publish an older snapshot over a newer one.

### Changed

- The broad review-requested search is now sorted most-recently-updated first, so when it does hit the row ceiling the PRs that get dropped are the least recently touched rather than an arbitrary set.
- GitHub's structured "resource limits exceeded" GraphQL error is now retried alongside the transient 502/503/504 gateway errors.

## [1.50.4] - 2026-08-31

### Changed

- A collapsed group now expands automatically when the active cmux tab moves into it, so the highlighted card is always visible instead of hidden behind a collapsed header. Once the active tab moves elsewhere, only groups opened this way collapse back again — a group you expanded yourself stays open, and manually collapsing an auto-expanded group sticks until the active tab leaves it. The Dismissed drawer is never auto-expanded.

## [1.50.3] - 2026-08-31

### Added

- The dashboard's own host workspace now gets a real card in the workspace list (title and focus-to-select only — no dismiss/close/refresh/rename/new-session, since those don't make sense for the terminal running this server, and closing it would kill the server). Previously the host was excluded entirely, so cmux's native focus landing on its tab left every card in the dashboard unhighlighted with no way to tell where you were. The host gets its own dedicated group that always sorts last, regardless of its title — separate from its actual directory's group, so real agent activity sharing that same repo (e.g. someone working on this dashboard's own code) keeps its normal alphabetical spot instead of being pulled down with the host.
- `/api/close` now rejects requests targeting the dashboard's own host workspace server-side, rather than relying solely on the UI hiding its close button — a stale page or a direct request could otherwise still kill the server's own terminal.

### Fixed

- Tab-order sync now lists the dashboard's own host workspace explicitly in the `reorder-workspaces` call, placing it last within its own pin group instead of relying on cmux's "unmentioned workspaces trail listed peers" default. Note that cmux always keeps pinned tabs ahead of unpinned ones and `--order` can only sort within a pin group, so a host tab the user has pinned still sits first — that is a cmux constraint, not something the dashboard can override.
- Tab-order sync compares against cmux's reported order per pin group rather than as one flat list, so it no longer re-runs `reorder-workspaces` on every 5-second poll when any tab in the window is pinned. The desired flat order was unreachable in that case, so the comparison never matched and the CLI was re-invoked indefinitely.
- Tab-order sync de-duplicates workspace IDs before pushing an order, so a dismissed card that happens to point at the host workspace can't emit a malformed order with a repeated ID on every poll.
- The session count used for `config.maxSessions` no longer counts the dashboard's own host workspace, which would otherwise enforce the limit one real session early now that the host always has a card.

## [1.50.2] - 2026-08-27

### Fixed

- Pulls tab's GitHub GraphQL polling (`gh api graphql`) retries transient 502/504 gateway errors up to 3 times before falling back to stale data, instead of eating a full 2-minute poll cycle on the first hiccup. GitHub's search endpoint intermittently times out on the nested `commits`/`statusCheckRollup`/`reviewRequests` resolvers fanned out over up to 100 results — an external, load-dependent limitation, not something fixable by changing the query shape.

## [1.50.1] - 2026-08-27

### Fixed

- `workspace.list`/`system.top` calls were scoped to whichever cmux window is currently *selected* app-wide, not the dashboard's own hosting window — opening or focusing another cmux window could make the dashboard briefly render that window's workspaces as its own, corrupting cards. `listWorkspaces()` now pins itself explicitly to its own window (resolved once via `CMUX_WORKSPACE_ID`), so other cmux windows have no effect regardless of focus. Tab-order sync no longer needs to skip itself when more than one window is open.
- `system.top` without `all_windows: true` also only reflects the currently-selected window, not every open window — `getWindowCount()` was silently undercounting to 1 (the header badge never appeared even with multiple real windows open), and agent/bypass-permission tag detection was scoped to whichever window happened to be selected rather than consistently our own. Fixed at all four call sites.
- A dashboard tab left open across a plain server restart (not just the self-update flow) kept running its stale HTML/JS indefinitely — the websocket reconnects silently with no page reload. The client now compares a per-boot server id on every update and reloads on mismatch.

## [1.50.0] - 2026-08-26

### Added

- Workspace switches now reflect in the dashboard instantly instead of waiting for the next 5s poll: `Monitor` subscribes to cmux's `events.stream` (category `workspace`) over a dedicated socket connection and triggers a debounced out-of-cycle poll whenever cmux reports a workspace created/selected/closed/renamed/moved/reordered. Falls back to the existing polling loop if the event connection drops, and auto-reconnects if cmux restarts.
- Cmd+↑/↓ now works from the dashboard itself, not just inside cmux: it moves cmux's selection to the adjacent workspace in the dashboard's own displayed order (not cmux's tab order, which can differ) and brings cmux to the foreground, mirroring cmux's own shortcut. `POST /api/focus` gained an `activate` flag for this.
- `Monitor` now pushes Agent Triage's own display order into cmux's real per-window tab order on every poll (active items grouped/sorted as shown, dismissed items pushed to the end), so cmux's native tab navigation — including whatever you have cmd+↑/↓ bound to — walks the same order the dashboard shows, without needing to intercept cmux's shortcut at all. Agent Triage owns the ordering; a manual drag in cmux gets overwritten on the next poll. Skipped entirely while more than one cmux window is open (see below).
- Header warning badge when more than one cmux window is open. `workspace.list` only ever reflects the window Agent Triage is hosted in, so a second window silently breaks the dashboard's view — this surfaces it instead.

### Fixed

- `queue.js`'s priority sort now breaks ties by `workspaceId` instead of Map insertion order, so the list order no longer silently reshuffles when a notification's ID rotates (synthetic ↔ real) without the underlying workspace's actual state changing.
- `listWorkspaces()` was reading a per-workspace `window_id` field that doesn't exist — `workspace.list` returns one `window_id` for the whole batch, not per item — so every workspace's `windowId` was silently `null`. Fixed at the source.
- `Monitor.poll()` had no reentrancy guard, so an event-triggered poll could overlap with the regular 5s-timer poll — including issuing concurrent `reorder-workspaces` calls against the same cmux window, which corrupted cmux's own tab/workspace state during testing (a second window appeared with duplicate-looking workspaces under fresh ids). Overlapping calls now defer and run once, right after the in-flight one finishes.
- `notification.list` is global, but `workspace.list` is scoped to Agent Triage's own window — a notification for a workspace outside that window (e.g. from a stray second cmux window) used to linger forever as an unresolvable "Unknown" card, since it could never be matched to a title/directory. Notifications are now scoped to known workspaces, and stale ones are reaped like any other removed workspace.
- `Monitor`'s `subscribeWorkspaceEventsFn` fallback bypassed an injected `cmuxApi`'s own `subscribeWorkspaceEvents`, going straight to the real cmux module instead — fixed to check the resolved `cmuxApi` first.
- The dashboard's Cmd+↑/↓ handler only excluded `<input>` fields, not `<textarea>` or `contenteditable` elements, so it hijacked the native macOS text-navigation shortcut there.
- The workspace event-stream socket silently swallowed connection errors with no logging, so a permanently failed connection (instant-update stops working, falls back to 5s polling) had zero visibility.

## [1.49.0] - 2026-08-20

### Added

- Ticket drawer now shows an editable directory picker so "Discuss It", "Investigate and plan", and "Start work on it" dispatch to the right working directory instead of always falling back to the default. Guessed in order: this ticket's Jira project's most-recently-used directory, then global recency, then the default directory — which is a pickable entry in its own right, so picking it sticks and is remembered like any other choice. Every ticket dispatch — whether you changed the field or left the guess — updates the history, so the guess keeps improving with use. Launching an agent from a PR doesn't touch it.
- New `GET /api/directories` endpoint backing the picker; excludes git worktrees from the listed directories, since a linked worktree isn't an independent checkout and would just duplicate its main repo in the list. Returns the guess explicitly rather than leaving the client to read it off the top of the list, so a fresh install with no history guesses the default directory instead of whichever checkout sorts first alphabetically.

### Fixed

- `resolveCwd` now honors `config.defaultDirectory` instead of a hardcoded `~/workspace`.

## [1.48.0] - 2026-08-14

### Added

- New consent-gated integrations now nudge the user instead of waiting to be discovered: a header badge (next to the update indicator) and a "New" cue on the Settings row persist until the user explicitly enables or dismisses it. Clicking the badge opens the same consent dialog Settings uses. Once decided — either way — it never nudges again, tracked via a `decidedIntegrations` list in `config.json` (excluded from the config-shape schema, like `configVersion`, so no migration is needed).

## [1.47.0] - 2026-08-14

### Added

- Settings → Integrations: a dedicated section for consent-gated optional features that change state outside the app's own footprint. Enabling always shows a confirm dialog describing what it does and what it touches; disabling rolls back immediately. Status is always read live, never cached.
- Worktree indicator hook, as the first integration: registers a Claude Code `PostToolUse` hook (`EnterWorktree`/`ExitWorktree`) that keeps the worktree pill accurate when an agent enters/exits a worktree mid-session, not just when a pane is opened directly at a worktree path. `bin/install-worktree-hook.sh`/`bin/uninstall-worktree-hook.sh` remain directly runnable too — the Settings toggle shells out to the same scripts.

## [1.46.2] - 2026-08-14

### Fixed

- `src/worktree.js`'s identity and worktree-registration caches could disagree for up to 30s: a directory removed and recreated at the same path (e.g. a worktree torn down and rebuilt) could report a freshly-rechecked `isWorktree: false` while still returning the old, stale `repoRoot`/`repoName` — a workspace card could stay folded into the wrong repo's group for up to 30 seconds. Both facts are now one cache entry, refreshed together.
- `src/monitor.js`'s poll cycle resolved each notification/workspace's worktree identity sequentially; a cold or expired cache serialized a git subprocess round-trip per item instead of resolving them concurrently.

## [1.46.1] - 2026-08-14

### Fixed

- `bin/install.sh` no longer skips the skill-symlink loop on a re-run when the auto-start hook is already installed — it previously `exit 0`'d before reaching that loop, so a skill added after first install never got linked until the auto-start hook itself was reinstalled from scratch. Also handles a plain file (rather than a symlink) left at the target path, which would otherwise abort the script under `set -e`.

## [1.46.0] - 2026-08-14

### Added

- Workspace cards show a worktree pill (with repo/worktree tooltip) when the pane is in a linked git worktree.

### Changed

- Workspace groups are now keyed by repo instead of raw directory, so a repo's main checkout and all its worktrees share one group. Non-repo folders (e.g. a plain `~/workspace` shell) still group by directory as before. A pane in a repo subdirectory now folds into that repo's group instead of forming its own.

## [1.45.6] - 2026-08-13

### Changed

- Clickable deploy dots on the pulls tab now scale up with a ring outline on hover, making it obvious they open the Buildkite build. Dots with no known build stay inert.

## [1.45.5] - 2026-08-13

### Fixed

- Recreating the dedicated external-links window (after the user closed it) could land on a blank `chrome://new-tab-page/` instead of the target URL — a freshly created Chrome window's default tab starts loading its own new-tab-page asynchronously, which non-deterministically raced whatever we did next to set the real URL. Setting the URL is now retried for up to 1.5s until it actually sticks, instead of being set once and trusted.

### Added

- Documented the hard dependency on Google Chrome (and macOS Automation permission) for opening PR/ticket links and deploy dots — README prerequisites/features and CLAUDE.md, since nothing previously called out that this feature is Chrome-specific with no equivalent for other browsers.

## [1.45.4] - 2026-08-13

### Fixed

- `/api/open-external` no longer reuses "any Chrome window that isn't the dashboard" for external links — that heuristic matched whichever regular browsing window happened to be open and dumped new tabs into it, cluttering the user's own window instead of a dedicated one. It now tracks the AppleScript window id of the window it last opened a link into and only reuses that one, creating a fresh dedicated window if it was closed (or on first use since the server started).

## [1.45.3] - 2026-08-13

### Fixed

- `/api/open-external` no longer interpolates the caller-supplied URL into the AppleScript source. Only `/^https?:\/\//` was checked, so an embedded double quote could close the string literal and append arbitrary AppleScript (including `do shell script`) — reachable from any page in the browser, since CORS is wildcard and the server binds all interfaces. The URL is now parsed with `new URL()` and passed to `osascript` as an argv item.
- Every mutating endpoint (`/api/new-workspace`, `/api/restart`, `/api/update`, `/api/close`, `/api/config` POST, and others), not just `/api/open-external`, now rejects cross-origin requests — the same wildcard-CORS exposure applied to all of them, not only the one endpoint that happened to touch AppleScript.
- Opening a link into a brand-new Chrome window (no existing non-dashboard window to reuse) no longer leaves a blank tab focused with the real URL sitting unfocused in a second tab. The new window's existing default tab is navigated directly instead of adding another one.
- External links now raise the Chrome window they were opened into, instead of just calling `activate` (which fronts whichever Chrome window was last frontmost — usually the dashboard window the click came from).
- PR/ticket title links, the tickets tab's parent-key chip, the "more →" repo link, and the action drawer's "Open in GitHub"/"Open in Jira" link now respect cmd/ctrl/shift/opt-click for native background-tab/new-window behavior instead of unconditionally preventing default, matching the Buildkite deploy dots' click handling.

### Changed

- Buildkite deploy dots route a plain left-click through `/api/open-external` so the build lands in a separate window rather than the dashboard's own, consistent with every other external link. Cmd/ctrl/shift-click keep native browser behavior, and `openExternal()` now falls back to `window.open` when the server reports that `osascript` failed (Chrome missing, or Automation permission not granted) instead of silently doing nothing.

## [1.45.2] - 2026-08-13

### Fixed

- PR/ticket "Open in GitHub"/"Open in Jira" links (action drawer, row titles, and the tickets tab's parent-key chip) now carry a real `href` instead of relying solely on an `onclick` handler (the action drawer's link was hardcoded to `href="#"`). Middle-click, right-click "copy link"/"open in new tab", and hover-preview now work; a normal left-click still goes through the existing window-reuse flow unchanged.

### Changed

- `/api/open-external` now logs when it rejects a missing/malformed URL, and logs if the underlying `osascript` call fails, instead of silently returning `{ok: true}` either way. A "clicking a PR did nothing" report was previously a dead end with no signal on either the client or server side.

## [1.45.1] - 2026-08-13

### Fixed

- Refreshing a workspace now actually submits `/reload-plugins` instead of leaving it typed in Claude Code's input box. Enter was sent immediately after the text, so the slash-command autocomplete dropdown consumed it as "accept suggestion" rather than "submit". The refresher now reads the input box after every step — it confirms the command landed there, re-sends Enter while the box still holds it, and reports an error if the command never submits or if the dropdown replaced it with a different one.

## [1.45.0] - 2026-08-13

### Removed

- Question pills: workspace cards no longer scrape terminal screen content to guess at multi-choice menus and render clickable answer buttons. The heuristic had no structured signal to work from (it can't tell an AskUserQuestion menu from a permission prompt or an arbitrary CLI confirm), so it was fundamentally unable to be both complete and accurate — every fix for a false positive introduced new false negatives. Cards for "waiting" notifications now just show the plain notification body, same as before question detection kicked in. Also removes the now-unused `/api/respond` endpoint and `cmux.readScreen`.

## [1.44.0] - 2026-08-12

### Added

- Merged-PR deploy dots are now clickable when the deploy-status API reports a Buildkite build (`execution_ref`) — opens the build in a new tab. Dots without a known build link render as before (non-clickable).

## [1.43.7] - 2026-08-12

### Fixed

- Tickets tab pagination now resumes via the Jira search API's own `nextPageToken` instead of a hand-rolled `key > lastKey` cursor. That cursor compared alphabetically-sorted keys against Jira's internal numeric issue ID, which don't correlate across projects — any JQL spanning more than one project (e.g. the default, unscoped JQL) silently stopped after the first page, permanently dropping every project whose keys sorted alphabetically later but had lower internal IDs.

## [1.43.6] - 2026-08-12

### Fixed

- Merged PR deploy dots now show the most recent deployment per environment instead of whichever entry happens to land last in the deploy-status API's array. The API doesn't guarantee chronological order, so a retried deploy could show as `errored` even after a later success — `parseDeployments` now picks by `started_at`/`finished_at` per environment.

## [1.43.5] - 2026-08-11

### Fixed

- `writeConfigFile`/`loadRawConfig` tests now round-trip against a scratch temp file instead of the real `config.json`. `test/config.test.js` was writing to the shared config file mid-run, which raced with other test files that read `config.json` synchronously at import time (`node --test` runs test files concurrently) — an occasional CI flake ("Unexpected end of JSON input" in `monitor.test.js`/`refresh.test.js`).

## [1.43.4] - 2026-08-11

### Fixed

- Action drawer's PR lookup (`findPrByUrl`) now checks the Merged sub-tab's PR list, not just Mine and Reviews — opening the drawer for a merged PR (e.g. via "Discuss It") no longer fails to find it.

## [1.43.3] - 2026-08-11

### Fixed

- cmux socket auto-detection now follows the `last-socket-path` pointer file and checks the XDG state dir (`~/.local/state/cmux/cmux.sock`), fixing "Could not find cmux socket" on cmux 0.64.22+, which moved the socket out of `~/Library/Application Support/cmux`.

### Changed

- Raised supported cmux version range max to 0.64.22 — verified the RPC wire protocol is unchanged, only the socket location moved.

## [1.43.2] - 2026-07-31

### Fixed

- Merged PRs tab no longer shows deploy dots for repos with no deployment tracking. A 404 from the deploy-status API is cached per-commit (so an untracked repo or a not-yet-ingested commit is skipped) without suppressing dots for the rest of the repo. A repo is marked "tracked" only after a real deployment state is observed — the all-`unknown` sentinel from a brief off-VPN/unreachable poll no longer flips it. Once tracked, all-`none` PRs show dots correctly (waiting to deploy).

## [1.43.1] - 2026-07-30

### Fixed

- Pull requests tab now polls each query (mine, reviews, merged) independently, so a single failing query (e.g. a GitHub 502) no longer fails the whole poll — failed queries retain their last-known data while the others update.

## [1.43.0] - 2026-07-30

### Added

- Pulls and Tickets action drawers gain a "Discuss It" action (listed first) that opens a Claude session with the PR or ticket in context for questions or discussion, without taking action.

## [1.42.0] - 2026-07-29

### Added

- Pull requests tab now detects Trunk.io merge-queue state for repos that use Trunk's merge queue (a GitHub App) instead of GitHub's native merge queue. A queued PR shows the `queued` badge, and a PR that failed while in the queue shows a new red `queue failed` badge and counts toward the tab's actionable badge.

### Changed

- CI status ignores the Trunk merge-queue check so a queued PR no longer reads as perpetually pending CI.

## [1.41.0] - 2026-07-29

### Added

- Pull requests tab now has a **Merged** sub-tab showing your recently merged PRs (5 most recent per repo, merged within the last 30 days), grouped by repo. When a deploy-status API is configured, each row shows per-environment deploy indicators — P (production), S (staging), D (demo): green = deployed, red = errored, amber (pulsing) = in progress, gray = not deployed. Merged PRs render immediately and the dots fill in via background enrichment.
- New `tabs.pulls.deployStatus` and `tabs.pulls.deployStatusUrl` config fields (config migration v1). Deploy dots are populated from the deploy-status API at `deployStatusUrl` (or the `DEPLOY_STATUS_API_URL` env var); when neither is set the sub-tab shows merged PRs without dots.
- Each repo group in the Merged sub-tab has a "more →" link to that repo's merged PRs for you on GitHub.

### Changed

- The merged-PR search uses a `sort:updated-desc` qualifier to skew GitHub's first-100-result window toward the most recent merges. Known limitation: no pagination past 100 results, so an author with more than 100 merges in 30 days may not see every repo's most-recent merges.

## [1.40.1] - 2026-07-29

### Changed

- Replaced an internal project codename with a generic placeholder in test fixtures.

### Added

- `CLAUDE.md` guardrail: this is a public repo — no internal hostnames, codenames, secrets, or company data; internal endpoints must come from env vars or user config.

## [1.40.0] - 2026-07-27

### Added

- Pull request tab now shows a distinct `queued` status for PRs in GitHub's native merge queue, instead of `approved`. Queued PRs sort ahead of approved ones. (Trunk.io merge queues are not detected — GitHub's `isInMergeQueue` field only reflects the native queue.)

## [1.39.1] - 2026-07-17

### Fixed

- Workspace rename (edit) button no longer silently fails when a title contains an apostrophe or other single quote. The edit control now passes the title via `data-*` attributes instead of an inline JavaScript string literal, eliminating the quote-injection that broke the click handler.

## [1.39.0] - 2026-07-16

### Changed

- Ticket and pull request titles now show in full, wrapping to multiple lines instead of truncating with an ellipsis. Wrapped lines stay aligned under the title text (the PR number / ticket key sits in a fixed left column), so long descriptions are readable at a glance without hovering.

## [1.38.0] - 2026-07-16

### Added

- Focus indicator: when the dashboard window loses keyboard focus, the page dims to signal that dictation/keystrokes are landing elsewhere (e.g. the cmux workspace) rather than the dashboard.

## [1.37.0] - 2026-07-14

### Added

- Config compatibility & migration system: `config.json` now carries an integer `configVersion`. On startup the server backs up and migrates any config behind the current version (`src/migrations.js`), so field renames/moves/removals in future releases no longer silently orphan a user's settings. Ships inert with zero migrations.
- Config validation surfaces warnings for unknown keys and invalid enum/type values in a dismissible banner in the Settings modal (also exposed via `/api/config` as `configWarnings`). In steady state this never fires — a warning means a migration was missed.
- `config.shape.json` snapshot plus `npm run config-snapshot` and an extended `npm run version-check` gate: a PR that changes the config shape now fails the check unless it adds a migration, bumps `configVersion`, refreshes the snapshot, and updates `config.example.json`.
- `/config-migration` repo skill to author a migration and pass the gate.

### Fixed

- Settings save (`POST /api/config`) now preserves `configVersion` verbatim instead of dropping it, which previously would have re-run every migration on the next load.

## [1.36.0] - 2026-07-14

### Added

- Tickets tab: `excludeProjects` config field to hide tickets from specific Jira projects. Accepts a comma-separated list of project keys (e.g. `"USPUDU, BBO"`) and is editable in the settings UI.

### Fixed

- Tickets tab: use `statusCategory != Done` instead of `status != Done` in the default JQL. Tickets in terminal statuses like "Won't Fix" or "Closed" were incorrectly appearing because only the literal "Done" status was excluded.

## [1.35.1] - 2026-07-13

### Fixed

- Tab header: tab labels with count badges no longer wrap to a second line; tabs now size to their content and share leftover space instead of splitting the row evenly

## [1.35.0] - 2026-07-13

### Changed

- Tickets tab: refactored transport layer — mcpproxy and Runlayer each implement a common `detect`/`searchIssues`/`pageSize` interface; shared cursor-based pagination loop replaces duplicated code
- Runlayer transport: per-transport page size (100 vs mcpproxy's 3), passes `maxResults`, derives `isLast` from standard Jira pagination fields when not explicit
- Runlayer server URL auto-detected from `~/.claude.json` (servers added via `claude mcp add --transport http`); only `tabs.tickets.runlayerUserApiKey` needs to be set explicitly
- Improved hint messages guide Runlayer setup when key is missing

## [1.34.2] - 2026-07-10

### Added

- Tickets tab: filter bar with a Backlog toggle; backlog items are hidden by default and the button shows the hidden count

### Fixed

- Tickets tab: cursor-based pagination now fetches all pages correctly by using smaller page sizes to avoid mcpproxy truncation

## [1.34.1] - 2026-07-10

### Changed

- Drawer action buttons show "(dangerously)" label when shift is held

## [1.34.0] - 2026-07-09

### Added

- Pull Requests and Tickets tabs: a "Workspace limit reached" banner now appears at the top when the cmux workspace limit is hit, and the per-row action button is disabled (with a tooltip) since every action opens a new workspace.

### Changed

- Renamed "session limit reached" to "workspace limit reached" everywhere (API errors, banners, toasts) — the limit counts cmux workspaces, including terminal sessions.

## [1.33.0] - 2026-06-30

### Added

- Pull Requests tab: "Fix CI" action button in the drawer. Checks out the PR branch and runs `/ci fix` to investigate and fix failing CI, with a manual fallback if the skill isn't installed.

## [1.32.0] - 2026-06-29

### Added

- Tickets tab: Runlayer MCP fallback transport. When `mcpproxy` is unavailable, the dashboard can connect directly to a Runlayer-hosted Jira MCP server via HTTP. Configure `runlayerUrl` and `runlayerApiKey` under `tabs.tickets` in `config.json`, or set the `RUNLAYER_USER_KEY` env var.
- New `src/runlayer-mcp.js` module: lightweight MCP client for Runlayer Streamable HTTP servers, handling the initialize/initialized handshake and session management.
- Transport auto-detection: the tickets tab now tries mcpproxy first, then Runlayer, with clear hint messages for each failure mode.
- Friendly error messages for Runlayer auth issues (401/403) guiding users to the correct API key type.

## [1.31.1] - 2026-06-29

### Added

- Shift-click danger mode for action drawer: hold Shift when clicking PR or ticket actions to spawn the Claude session with `--dangerously-skip-permissions`. Buttons turn red while Shift is held, matching the existing workspace tab behavior.

## [1.30.0] - 2026-06-26

### Added

- Tasks tab: persistent task list with REST API (`GET/POST /api/tasks`, `PATCH/DELETE /api/tasks/:id`). Tasks survive server restarts via `data/tasks.json`. Configurable expiry via `maxAgeDays` and `expireBehavior` (`hide`/`delete`). Disabled by default.
- Tasks tab frontend: checklist UI with inline add input, checkbox toggle (strikethrough for done items), hover-reveal delete button, and badge showing count of incomplete tasks.
- `triage-tasks` Claude skill: manage the task list programmatically from any Claude Code session. Installed automatically by `bin/install.sh`.

## [1.29.0] - 2026-06-26

### Added

- Bypass permissions indicator: workspace cards now show a red left border when a Claude Code session is running with `--dangerously-skip-permissions`. Detected live via process inspection each poll cycle, so the indicator updates if a session is restarted with different flags.

## [1.28.0] - 2026-06-25

### Added

- Tickets tab story/epic groups are now collapsible — click a group header to expand or collapse its tickets. Click the parent key chip to open it in Jira.

### Changed

- Tickets and Pull Requests tabs now render each group as a soft card — a colored left accent rail plus a subtle background tint and rounded edge — making it clearer which items belong to which story/epic or repo.
- Group headers on the Tickets and Pull Requests tabs are slightly larger with a small gap above their rows; on the Tickets tab the story summary truncates and the key chip stays pinned to the right.
- Removed the per-group column-header rows (Ticket/Status, PR/Status/CI) from the Tickets and Pull Requests tabs for a cleaner look.
- Group cards on the Tickets and Pull Requests tabs now brighten with a full-accent rail on hover, and the spacing between groups was increased for clearer separation.
- Tickets tab content now starts below the Refresh button row instead of crowding it.

## [1.27.4] - 2026-06-24

### Fixed

- Tickets tab now reliably detects and loads Jira issues. Four bugs fixed: (1) `unwrapMcpResponse` only matched object-shaped Go map values but the Atlassian resources endpoint returns an array; (2) server health check required `connected === true`, which is unstable for HTTP-backed servers; (3) no retry on detection failures caused startup races to block for the full 3-minute poll interval; (4) `extractIssues` only looked for a `"text":"<escaped JSON>"` wrapper but the search endpoint now returns issues JSON directly in the Go map text field.

## [1.27.3] - 2026-06-24

### Fixed

- Dismissed workspace cards whose cmux workspace has been closed are now reaped on the next poll, instead of lingering forever in the Dismissed list. Previously the cleanup pass only removed active cards, so a dismissed card for a gone workspace couldn't be cleared and reappeared after the optimistic "close" window expired.

## [1.27.2] - 2026-06-18

### Removed

- Removed the non-functional Approve/Deny buttons from permission cards. They sent `y`/`n` keystrokes that don't match Claude Code's numbered permission menu, so clicking them did nothing. Click the card to jump to the workspace and answer the prompt in the terminal.

## [1.27.1] - 2026-06-17

### Fixed

- Clicking the header update button now shows a sticky "Updating…" indicator that persists through polling cycles until the page reloads on the new version, instead of the progress state being clobbered by the next broadcast.

## [1.27.0] - 2026-06-17

### Added

- GitHub Actions CI that runs version-check and tests on every PR to master

## [1.26.2] - 2026-06-17

### Fixed

- In-app update no longer leaves `package-lock.json` dirty, so updates stop requiring a manual `git checkout package-lock.json` first. The update now runs `npm ci` (which never rewrites the lockfile) instead of `npm install`, `package-lock.json`'s version is synced with `package.json`, and `version-check` fails if the two drift.

### Changed

- Document `npm version --no-git-tag-version` as the correct way to bump versions (keeps `package.json` and `package-lock.json` in sync); hand-editing `package.json` is what caused the lockfile drift.

## [1.26.1] - 2026-06-12

### Fixed

- Dangerous session refresh no longer falls back to `--continue` when no session UUID is found. A workspace with no prior session now launches a fresh `claude` process instead of incorrectly resuming an unrelated session.

## [1.25.0] - 2026-06-11

### Added

- Shift+click on refresh buttons (per-session and Refresh All) relaunches sessions with `--dangerously-skip-permissions`. Refresh affordances turn red while Shift is held as a visual warning.

## [1.24.0] - 2026-06-10

### Added

- Shift+click on any "New Session" button launches a session with `--dangerously-skip-permissions`. Buttons turn red while Shift is held as a visual warning.

## [1.23.4] - 2026-06-09

### Fixed

- Replace fixed 1-second sleep before `/reload-plugins` with a screen-stability poll so the command is sent only once the terminal output has settled after session resume

## [1.23.3] - 2026-06-02

### Fixed

- Auto-reload the page after pulling an update so new frontend code takes effect immediately

## [1.23.2] - 2026-06-01

### Added

- Recent directories now show relative timestamps (e.g., "3h ago", "2d ago") indicating when they were last active

### Changed

- `timeAgo` helper now scales through days and weeks instead of capping at hours

## [1.23.1] - 2026-06-01

### Fixed

- Refresh now sends `/reload-plugins` after resuming a session, ensuring updated plugins are picked up

## [1.23.0] - 2026-06-01

### Changed

- Default `defaultDirectory` is now `~/workspace` instead of home directory — avoids Claude Code trust prompts for new sessions
- Falls back to home directory if the configured path doesn't exist

## [1.22.2] - 2026-06-01

### Changed

- Removed accordion chevron, `(0)` count badge, and empty collapsible container from recent directory groups — they now render as flat labels with hover-revealed action buttons

## [1.22.1] - 2026-05-29

### Changed

- Replaced `maxVisibleGroups` config option with `maxRecentGroups` (default 4) — directly caps how many recently-used empty groups are shown, independent of active group count

## [1.22.0] - 2026-05-29

### Added

- Recent workspace groups: directories that had active sessions remain visible (dimmed, collapsed) after sessions close, keeping "New Session" and "New Terminal" buttons accessible
- `maxVisibleGroups` config option (default 8) to control how many total workspace groups are displayed
- `showRecentGroups` config option (default true) to toggle recent group display on/off

## [1.21.0] - 2026-05-28

### Added

- cmux version compatibility indicator: orange warning pill in header when installed cmux version is outside the supported range (too old or too new)
- Clicking the pill automatically downloads, mounts, and installs the recommended cmux version
- Settings panel now shows detected cmux version alongside the supported range

## [1.20.3] - 2026-05-28

### Fixed

- New workspaces now receive keyboard focus immediately via cmux `--focus` flag

## [1.20.2] - 2026-05-26

### Fixed

- Auto-start hook no longer depends on `CMUX_WORKSPACE_ID` env var (not set in cmux 0.64.10+); detects cmux via `__CFBundleIdentifier` with fallback to `CMUX_WORKSPACE_ID` for older versions
- Uninstall script now removes the full hook block instead of only 5 lines

## [1.20.1] - 2026-05-26

### Fixed

- Refresh button no longer overlaps the edit workspace title button on cards

## [1.20.0] - 2026-05-22

### Added

- Session refresh: exit and resume Claude Code sessions to pick up plugin updates without losing conversation context
- `POST /api/refresh-session` endpoint for refreshing a single session (async exit -> capture session ID -> resume)
- `POST /api/refresh-all` endpoint for refreshing all Claude Code sessions concurrently
- Per-card refresh button on Claude Code session cards (hidden for terminal workspaces)
- Toolbar "Refresh All" button in the Workspaces tab
- Spinner feedback on refresh buttons while in-flight, toast notifications on error or completion

## [1.19.0] - 2026-05-20

### Added

- Plugin config editor in the Settings panel — auto-discovers Claude Code plugins with `config.json` files and provides a raw JSON editor for viewing/editing user overrides
- `GET /api/plugins` endpoint for listing configurable plugins with refresh support
- `GET /api/plugins/:id/config` endpoint returning bundled defaults, user override, and resolved config
- `POST /api/plugins/:id/config` endpoint for writing user config overrides
- `DELETE /api/plugins/:id/config` endpoint for resetting to bundled defaults

## [1.18.1] - 2026-05-18

### Fixed

- Dismissed sessions no longer reappear when cmux rotates notification IDs — dismiss state now carries forward to the new ID unless the session escalates to a category requiring attention (e.g. running → permission)

## [1.18.0] - 2026-05-14

### Added

- Schema-driven config editing modal — click "Edit" in settings to modify all config fields in a form
- Toast notification system for confirming actions (config save, etc.)
- `GET /api/config/schema` endpoint exposing config schema, raw values, and resolved values
- `POST /api/config` endpoint for writing full config.json with auto-restart

### Removed

- Dedicated `POST /api/config/max-sessions` endpoint (superseded by `POST /api/config`)
- Max sessions toggle in settings panel (now part of the config modal form)

## [1.17.1] - 2026-05-14

### Fixed

- `categorizeNotification` now falls back to body text parsing when cmux subtitle is empty (cmux 0.64.3 moved notification info from subtitle to body)
- `listAgentWorkspaceIds` now detects Claude Code workspaces by title prefix (✳/⠂/⠐) when cmux workspace tags are empty (cmux 0.64.3 stopped setting process tags)

## [1.17.0] - 2026-05-12

### Added

- Configurable `maxSessions` limit (null = unlimited, number = hard cap) — disables new session/terminal buttons and shows a toast when active workspace count reaches the limit
- Server-side enforcement via 429 on `/api/new-workspace` and `/api/agent-workspace`
- Max Sessions toggle in the settings panel for runtime changes without editing config.json

## [1.16.0] - 2026-05-11

### Added

- Confirmation modal when upgrading from a non-master branch — asks to switch to master instead of showing an error

## [1.15.0] - 2026-05-11

### Added

- Configurable `defaultDirectory` for "New Session" and "New Terminal" toolbar buttons — defaults to home directory, set in config.json to always open in a specific location
- "Edit" button in the settings panel opens a Claude session pre-loaded with the current config and a prompt to walk through changes

## [1.14.7] - 2026-05-11

### Fixed

- Workspaces no longer appear in both the active and Dismissed sections after chatting with a dismissed session — dismissed entries are now restored to active when their workspace produces fresh activity, instead of ghosting under a stale id

## [1.14.6] - 2026-05-08

### Changed

- "Assigned to me" filter on Reviews sub-tab now defaults to on

## [1.14.5] - 2026-05-06

### Fixed

- Fixed server crash after in-place update — missing `return` in `/api/update` success path caused headers to be written twice

## [1.14.4] - 2026-05-06

### Fixed

- Eliminated spurious scrollbars on Workspaces tab caused by toolbar buttons overflowing the container

## [1.14.3] - 2026-05-06

### Fixed

- Version pill now refreshes immediately on reconnect instead of racing with a fetch before the server is up
- Deduplicated changelog entries from overlapping PR merges

## [1.14.2] - 2026-05-06

### Fixed

- Server now restarts after in-place update so the new version and code take effect immediately
- Fixed settings restart button — `process.exit(0)` killed the server permanently since `--watch` only restarts on file changes, not process exit. Both restart and update now touch `src/server.js` to trigger `--watch`

## [1.14.1] - 2026-05-06

### Fixed

- Fixed duplicate "Agent Triage Dashboard Host" workspaces — `close-workspace` was called with `--name` (unsupported), so stale workspaces were never cleaned up
- Autostart now uses `find-window` for exact title matching and closes all stale duplicates before creating a new workspace

## [1.14.0] - 2026-05-06

### Added

- Auto-update notification: checks `origin/master` every 30 minutes for newer versions
- Update indicator in header with "What's New" modal showing changelog diff
- In-place update button that runs `git pull` + `npm install` (server auto-restarts via `--watch`)
- `POST /api/check-update` endpoint for manual refresh
- `POST /api/update` endpoint with dirty-tree safety check

## [1.13.3] - 2026-05-06

### Fixed

- Claude sessions are now detected via cmux process tags instead of notification history, fixing workspaces showing as "terminal" after dashboard restart
- Workspaces correctly revert to "terminal" when Claude exits

## [1.13.2] - 2026-05-06

### Fixed

- New Session and New Terminal buttons now only appear on group headers (on hover), not on individual cards

## [1.13.1] - 2026-05-06

### Fixed

- Dismissed cards now show a "close" button alongside "restore" so workspaces can be closed directly

## [1.13.0] - 2026-05-06

### Added

- New Session and New Terminal buttons in the toolbar, per-group headers, and per-card actions
- Session buttons launch Claude Code in the target directory; terminal buttons open a plain shell
- CSS tooltips (`data-tip`) for instant hover labels on all new buttons

## [1.12.2] - 2026-05-06

### Fixed

- Workspace group collapse/expand state is now preserved across polling cycles

## [1.12.1] - 2026-05-05

### Fixed

- PRs from archived repositories are now silently excluded from the Mine and Reviews tabs — archived repos are read-only and can never be acted on

## [1.12.0] - 2026-05-05

### Added

- PR repo groups are now collapsible — click any repo header to fold it. Collapsed state persists across poll cycles and is tracked per sub-tab.

## [1.11.0] - 2026-05-05

### Added

- Settings panel with live server logs, resolved config display, and restart button
- Backdrop overlays on all drawers/panels — click outside or press Escape to close

## [1.10.0] - 2026-05-05

### Added

- Refresh button on Loops, Pulls, and Tickets tabs to trigger an immediate poll
- Button shows inline status feedback (green/red)

## [1.9.0] - 2026-05-05

### Added

- "Assigned to me" toggle button on the Reviews tab — filters to PRs where you are a direct, named reviewer rather than a team member

## [1.8.2] - 2026-05-05

### Fixed

- Jira detection now retries on each poll instead of failing permanently at startup
- Ticket fetch errors (rate limits, timeouts) shown in the tab instead of "No assigned tickets"
- Tab status (hints, availability) streams via WebSocket for real-time updates
- Poll errors show friendly one-line messages instead of raw mcpproxy stderr

## [1.8.1] - 2026-05-04

### Fixed

- Replaced N+1 GitHub API calls with single GraphQL query per PR section (authored + review-requested)

## [1.8.0] - 2026-05-04

### Changed

- All optional tabs (Loops, Pulls, Tickets) are now enabled by default with auto-detection; missing dependencies show a setup hint instead of hiding the tab
- Jira tickets are zero-config: auto-detected at startup when a Jira MCP server is available

## [1.7.1] - 2026-04-29

### Changed

- `npm start` now runs the server with `node --watch`, so backend changes pulled from master take effect on the next file change without a manual restart. The redundant `npm run dev` script was removed.

## [1.7.0] - 2026-04-29

### Changed

- Workspace groups on the Workspaces tab now sort alphabetically by directory and stay in that order — previously they reordered as item categories changed.

## [1.6.0] - 2026-04-29

### Added

- Clicking the version number in the header opens a modal displaying the project's changelog
- `GET /api/changelog` endpoint that serves `CHANGELOG.md` as plain text

## [1.5.0] - 2026-04-28

### Added

- Per-row action drawer on Pull Requests and Tickets tabs — clicking the Claude icon opens a side drawer with item metadata and a vertical action menu (status, review, address comments, update description for PRs; investigate, start work for tickets)
- Skill-backed actions fall back to plain-language instructions when the relevant plugin or skill isn't installed

## [1.4.0] - 2026-04-28

### Added

- Per-row Claude-icon button on Pull Requests and Tickets tabs that opens a new cmux workspace and launches Claude with the PR or ticket as initial context
- For PR rows, the new workspace opens in `~/workspace/<repo>` if cloned locally, falling back to `~/workspace` then `~`
- New workspaces are auto-selected and focused after creation

### Fixed

- Dismiss button on workspace cards no longer un-dismisses items on the next poll (`Queue.upsert` was unconditionally resetting `dismissed: false`)

## [1.3.1] - 2026-04-28

### Fixed

- `runCli` no longer passes `execFile`'s `timeout` option, which was sending SIGTERM to the cmux helper mid-write and causing it to crash with an unhandled `NSFileHandleOperationException` (SIGABRT). A JS-level timer rejects on slow invocations without killing the child process.

## [1.3.0] - 2026-04-27

### Added

- Author filter dropdown on the PR Reviews tab, auto-populated from review request authors
- Status filter dropdown on both Mine and Reviews PR tabs (open, draft, comments, approved)

## [1.3.0] - 2026-04-27

### Added

- "Terminal" category for plain shell workspaces — dimmed gray cards with `>_` icon, sorted below running agents
- Notification history tracking to distinguish Claude Code sessions from plain terminals

### Fixed

- Workspace tab badge now only counts items needing attention (excludes running and terminal)

## [1.2.1] - 2026-04-23

### Fixed

- Auto-start shell hook now uses zsh `precmd` instead of running during shell init, fixing broken-pipe failures when cmux socket isn't ready yet
- Replaced env-var guard (`_AGENT_TRIAGE_CHECKED`) with file-based marker keyed to cmux socket birth time, so the hook reliably fires after cmux restarts
- Stale lockfile detection — autostart now checks if the lock holder PID is alive and reclaims dead locks
- Stale server cleanup — detects and kills orphaned servers from previous cmux sessions before starting a new one

### Changed

- Dashboard now runs in a dedicated cmux workspace ("Agent Triage Dashboard Host") instead of a background `nohup` process
- Autostart reads port from `config.json` instead of hardcoding 7777
- Monitor filters out the dashboard's own workspace from notification cards

## [1.2.0] - 2026-04-23

### Added

- Auto-start via `bin/install.sh` shell hook (launches dashboard when cmux opens)
- `bin/uninstall.sh` to remove the shell hook
- Changelog guidelines in CLAUDE.md
- Dynamic version reading from package.json at runtime

### Fixed

- Race condition where multiple cmux shells could each create a Dashboard workspace

### Removed

- cmux `set-hook` based auto-start (hooks were stored but never fired by cmux)

## [1.1.0] - 2025-04-22

### Added

- Semver version check script (`npm run version-check`)
- CLAUDE.md with setup instructions and architecture reference

### Changed

- Right-aligned version display in header
- Simplified README auto-start instructions

### Fixed

- Loops detection reliability
- Socket RPC connection handling

## [1.0.0] - 2025-04-21

### Added

- HTTP + WebSocket server with polling data sources
- cmux workspace and notification monitoring
- Claude Loops plugin data integration
- GitHub PR fetching via `gh` CLI
- Jira ticket fetching via MCP
- In-memory notification queue with dismiss/restore
- Vanilla JS frontend dashboard (no build step)
- PWA support for full-screen installation
