---
name: ticket-sweep
description: Sweep my open Jira tickets against their GitHub PRs and propose status changes — In Progress to In Review when a non-draft PR is open, and to the post-merge status when a PR has merged — then apply the ones I approve. Also checks assignees, adds a label in bulk, and flags stories whose subtasks aren't finished. Use when I say "sweep my tickets", "sync my tickets with my PRs", "which tickets should move", "update ticket statuses from PRs", or "check my tickets in acceptance".
---

# Ticket Sweep

Compare my Jira tickets with the state of my GitHub PRs, list every ticket whose status is out of step, and move the ones I approve. Nothing is written to Jira until I confirm the list.

## Arguments

All optional; ask once for anything missing and a default doesn't fit.

- `--project <KEY>` — Jira project to sweep. Ask if the session has no obvious default.
- `--in-progress`, `--in-review`, `--merged` — status names for "being worked", "PR up for review" and "PR merged". Defaults: `In Progress`, `In Review`, and `Done`. Many teams use a QA or acceptance status after merge instead of `Done`, so confirm the merged status the first time.
- `--require-acceptance` — opt-in gate: a ticket only moves to the merged status when its description has a `## Verification steps` section (or a legacy `## Acceptance` one) telling a reviewer how to verify the change. Off by default; in the interactive flow, ask once alongside the merged-status confirmation. It applies to whichever status `--merged` names, so it works for `Done` and for a QA or acceptance status alike.
- `--label <name>` — a label to add to the tickets that move, or to a list of tickets I name.
- `--tickets <KEY,KEY,...>` — sweep only these instead of everything assigned to me.
- `--mode preview|apply` — non-interactive runs for a caller that shows the result to me and asks there. Omitted means the interactive flow below. See [Non-interactive modes](#non-interactive-modes).
- `--moves <json>` — apply mode only: the approved moves, `[{"key":"ABC-1","to":"In Review"}]`.

## 1. Collect tickets

Search Jira with the available Jira tools, for tickets assigned to me that aren't in a done state. Request only `summary`, `status`, `assignee`, `labels` and `parent`, plus `description` when `--require-acceptance` is on; the default field set is large.

Results are paged. Keep following the next-page token until the response says it is the last page, or tickets are silently missed.

## 2. Collect PRs

Use `gh search prs --author @me` for open PRs (with `isDraft`, `number`, `title`, `repository`, `url`) and for merged PRs (`--merged`, with `closedAt`). Pass search terms as positional arguments; `gh search prs` has no `--search` flag.

Match a PR to a ticket when the ticket key appears in the PR title, branch name or body. A PR with no key matches nothing; list those separately so I can tell you which ticket they belong to rather than guessing.

## 3. Classify

| Situation | Proposed move |
|---|---|
| Ticket is In Progress and has an open, non-draft PR | to In Review |
| Ticket has a merged PR and no open PR | to the merged status |
| Ticket is In Progress or In Review but its only PRs are drafts | no move; report as a mismatch |
| Ticket is in Backlog or To Do and has a merged PR | to the merged status, listed under its own heading since I didn't have it in flight |
| Ticket is in Backlog or To Do and has only a draft PR | no move; report as a probable In Progress |
| Ticket already sits in the target status | nothing |

A draft PR never counts as "in review". Never take a PR out of draft, and never merge one.

If a ticket has several PRs, it moves to the merged status only when none of them is still open.

## 3b. Check acceptance guidance

Only with `--require-acceptance`. For each proposed move to the merged status, read the ticket's description. The ticket passes when it has a `## Verification steps` heading (case-insensitive) with at least one content line beneath it before the next heading. A legacy `## Acceptance` heading passes the same way, so tickets written before the rename still count. The horizontal rule (`---`) above the heading and the italic auto-generated line directly under it (for example `_This section was automatically generated after the work was done, to help with acceptance._`) are boilerplate: they do not count as content, so the section needs at least one other non-blank line, such as a numbered step. Otherwise remove it from the moves and list it as blocked, with a note that its guidance is missing and `/flow-dev --acceptance <KEY>` writes it. Never draft or write the guidance here, and never move a blocked ticket. Moves to any other status (such as In Review) are not gated.

## 4. Check parents

For each story or task I'm about to move to the merged status, or that already sits in it, read its `subtasks` and report any that are in neither the merged status nor a done state. Moving the parent is still my call; say which subtasks are behind. This only covers sub-tasks, not child issues linked another way (epic or parent links).

## 5. Present, then confirm

Show one table per proposed move with the ticket key, its link, every PR matched to it, and its current status. Add a short note to a move when its PRs don't obviously deliver what the ticket's summary asks for (a related prerequisite, one of several PRs, a revert). A key match shows a PR is related, not that the ticket is done. Put the blocked tickets, mismatches and unmatched PRs in separate short lists. Then ask which moves to apply. Don't write anything before I answer.

## 6. Apply

For each approved ticket:

1. Read the ticket's available transitions and pick the one whose target is the wanted status. The transition id is usually the same across tickets in a project but read it, don't assume it.
2. Transition it.
3. Report the result per ticket, including any failure, and re-check the final status.

### Adding a label

When asked to label tickets:

1. Confirm each ticket is assigned to me before writing. If one isn't, say so and skip it; the key may be a typo.
2. Check the label already exists on other tickets so a typo doesn't create a new one.
3. Read each ticket's current labels first. Setting the labels field replaces the whole list, so send the existing labels plus the new one, never the new one alone.

The edit response echoes the whole ticket; read only the labels and status from it.

## Non-interactive modes

With `--mode`, nobody is available to answer questions: never ask, and end the reply with exactly one fenced `json` block holding the object below. Anything else in the reply is ignored.

### `--mode preview`

Run steps 1 to 4 (including 3b when `--require-acceptance` is passed) and write nothing: no transitions, no label edits. Use the default status names when none are passed.

```json
{
  "moves": [{ "key": "ABC-1", "summary": "...", "url": "https://...", "from": "In Progress", "to": "In Review", "pr": { "number": 12, "url": "https://..." }, "prs": [{ "number": 12, "url": "https://..." }], "note": "optional: why the PRs may not fully deliver the ticket" }],
  "blocked": [{ "key": "ABC-5", "summary": "...", "url": "https://...", "note": "No ## Verification steps section; run /flow-dev --acceptance ABC-5" }],
  "mismatches": [{ "key": "ABC-2", "note": "In Progress but its only PR is a draft" }],
  "unmatchedPrs": [{ "url": "https://...", "title": "..." }],
  "parentWarnings": [{ "key": "ABC-3", "behind": [{ "key": "ABC-4", "status": "In Progress" }] }]
}
```

Use empty arrays for anything that doesn't apply. `to` is the status the move would end in. `prs` and `note` on a move are optional; `pr` stays the primary PR.

### `--mode apply`

Do step 6 for exactly the tickets in `--moves` and nothing else: no search, no new matching. Skip the assignee check unless `--label` is given. Add the label only to tickets whose transition succeeded. A ticket that fails doesn't stop the rest.

```json
{ "results": [{ "key": "ABC-1", "to": "In Review", "ok": true }, { "key": "ABC-2", "to": "Done", "ok": false, "error": "no transition to Done" }] }
```

## What not to do

- Don't mark a PR ready, merge it, or change a PR in any way. This skill only changes Jira.
- Don't infer a match from similar titles. A ticket key in the PR, or my say-so, is the only link.
- Don't treat a status name as universal. If the merged status is a QA step, that's the status I mean; don't substitute `Done`.
