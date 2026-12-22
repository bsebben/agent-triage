---
name: pr-steward
description: Watch one of my open PRs for up to 24 hours and handle CI failures, review comments, merge conflicts and staying current with the base branch. Use when I say "steward this PR", "watch this PR", "babysit this PR", or right after drafting a PR. Accepts a PR URL or number; defaults to the current branch's PR.
---

# PR Steward

Watches a PR of mine and keeps it moving until it merges, closes or the watch window is up. It never merges and never marks a PR ready.

## Arguments

- `<PR url | number>` — optional; defaults to the current branch's PR (`gh pr view`).
- `--for <hours>` — watch window, default 24.
- `stop` — stop the watch for this PR (TaskStop the monitor, say so).
- `status` — print the status block (see Status block) in your reply, plus attempts used.
- `--once` — one sweep only, no watcher.

## Hard rules

- Only PRs authored by me (`gh pr view --json author` equals `gh api user --jq .login`). Anything else: stop and say so.
- Never merge, never `gh pr ready`, never `gh pr create`. The PR stays a draft until I promote it.
- Push only as `git push origin <branch>`. No `-u`. `--force-with-lease` only right after a rebase this skill did, on this PR's branch.
- Never touch the default branch. Never edit agent config or CI workflow files to make a check pass.
- Reply on GitHub when addressing review feedback (see Comments). Keep replies to one or two lines.
- Never enable auto-merge, and never disable it. It is only ever read (`autoMergeRequest`); turning it on is mine to do.
- Never open a new cmux workspace, pane or session (`cmux new-workspace`, `cmux new-pane`, a dispatch skill, a background agent in its own workspace). Loop in the session this was invoked from, using `Monitor` for the watch. Only the dashboard's Autopilot button starts a fresh session, and that session runs the whole watch itself.
- Fail safe: when unsure whether something is a real failure, a gate, or a judgment call, report it and wait. Never push a speculative fix.

## Showing the user

The user does not see Monitor notifications, `<task-notification>` blocks or Bash tool output in their window. The only text they read from this skill is your own reply. So:

- **Every watcher event gets a reply.** Start each reply to an event with one line saying what arrived and what you are doing about it ("CI_SETTLED: 2 passing, 1 failing"). Silence is a bug, including for events you ignore (`CI GATE`): say "gate pending, ignoring" in one line.
- **The status block is the table `status.sh` prints, pasted by you into your reply.** Run `status.sh` (below), then paste its stdout, character for character, into a fenced code block in the same reply. The user wants the table. Never replace it with your own lines of text, a bullet list, a markdown table you built, or a summary of it; a one-line comment may go above or below the block, never instead of it. Running the script is not showing it: a block that only appears in a Bash result was not shown.
- Print the block at each of these moments, and say which one it is:
  1. after the initial sweep (setup step 6);
  2. on `CI_SETTLED`, `AUTOMERGE`, `BEHIND` and `CONFLICT`, after you have acted on the event;
  3. after every push;
  4. for `status`, and in the final summary.

## 1. Resolve and set up

1. Resolve the PR: `gh pr view <arg> --json number,url,headRefName,baseRefName,state,author,isDraft`. Must be `OPEN` and mine.
2. Locate the branch. If this session's checkout is already `headRefName`, use it. Otherwise find a worktree with `git worktree list --porcelain`. If there is none, `git fetch origin <branch>` then `git worktree add <path> <branch>` (no `-b`), then `EnterWorktree --path` on it. Never `cd`; use `git -C`.
3. Record the start time and deadline (`now + --for`). Keep per-failure attempt counts for this watch.
4. Arm the watcher first, then sweep (so nothing is missed between the two):

```
Monitor(
  command: "bash ${CLAUDE_PLUGIN_ROOT}/skills/pr-steward/scripts/watch.sh <owner/repo> <pr> <deadline-epoch> 60 ${CLAUDE_PLUGIN_DATA}/gates.txt",
  description: "PR <n> events (CI, comments, conflicts)",
  timeout_ms: 1800000)
```

The watcher stays silent on everything that exists when it starts. Monitor caps one arm at 30 minutes: when it expires and the deadline has not passed, re-arm with the same arguments (its state persists, so nothing is replayed).

5. Initial sweep. Detect in parallel: gather conflict/behind state, auto-merge state, failing checks and unresolved review findings in one batch of read-only calls. Then execute serially (see Order of work).
6. Print the status block (see Showing the user), after the sweep and any fixes it led to. Do this before you end the turn, even when nothing needed doing.

## Order of work

Detection is parallel and read-only; changes are serial because they all land on one branch.

1. Detect: conflicts/behind, failing checks, unresolved review findings, all at once.
2. For each review finding you are not already confident about, spawn an independent verifier subagent given only the finding, the diff and the surrounding code, not your own verdict. If it agrees with you, confidence is high and you act. If it disagrees, confidence is mixed: report it and wait.
3. Execute in order: resolve conflicts first (they move review line anchors), then fix CI and review findings, then push once and reply on the threads.
4. If nothing needs doing, just keep monitoring.

## 2. Events from the watcher

| Line | Meaning | Action |
|---|---|---|
| `CI GATE <name>` | Check listed in `gates.txt` | Ignore. Treat as pending on review. |
| `CI GATE? <name>` | Probably a gate (name looks like one, or no description) | Apply the evidence rule once. If no concrete cause, report it as an unknown gate and ask whether to add it to `gates.txt`. |
| `CI FAIL <name>` | Real-looking failure | Fix per below. |
| `CI_SETTLED` | Nothing pending | Summarize in one line, then print the status block. |
| `COMMENT <id> <author> <where>: <text>` | New review comment, review or PR comment | Handle per Comments. |
| `CONFLICT` | Branch conflicts with its base | Update from base per below, then print the status block. |
| `BEHIND` | Base moved | Update from base only if the up-to-date policy below says to; otherwise note it once and wait. Print the status block either way. |
| `AUTOMERGE` | Auto-merge was just turned on | Re-evaluate the up-to-date policy: if the branch is behind and the repo requires it, update now. Print the status block. |
| `MERGED` / `CLOSED` | Done | Print the final summary, stop, run `record-verdict.sh prune`, suggest `ExitWorktree` and cleaning up the worktree. |
| `EXPIRED` | Watch window up | Summarize open items, stop, run `record-verdict.sh prune`. |

### CI failures

Evidence rule: only a failure whose logs name a concrete cause (failing test, lint or type error, compile error) that traces to files in the diff is fixable. Anything else is "unknown": report once, treat as pending, do not retry.

1. Read the failing job's log (`gh run view --log-failed`, or the CI provider's build page for external checks).
2. A flake or infrastructure error (timeout, runner lost, network, nothing in the log tied to the diff): re-run once. A log that names a cause tied to the diff is not a flake, so never ask for a retry there.
   - GitHub Actions: `gh run rerun --failed`.
   - Buildkite: the steward's access is read-only and has no retry tool, so do not skip the retry silently. Record what you concluded about each failing build with `bash ${CLAUDE_PLUGIN_ROOT}/skills/pr-steward/scripts/record-verdict.sh <owner/repo> <pr> <build-url> <flaky|real> <one-line reason>`, once per build, so the status block can show it. For a `flaky` build the block's `Needs manual retry` line carries the build link: name any jobs stuck in `waiting` behind the failed one (read the build with the Buildkite MCP if `status.sh` could not), send a `PushNotification` if available, and wait for the human to press "Retry failures". For a `real` build no retry is requested and you fix it. Until a build has a verdict the block shows it as not analysed yet, so never leave one unrecorded.
   - A second failure of the same check after a retry is a real finding.
3. A real cause: fix in the worktree, run the affected tests, commit in the repo's commit style, then push.
4. Maximum 2 attempts per distinct failure (same check name and same error). After that: report `blocked`, send a `PushNotification` if available, stop trying that failure.
5. If a local pre-push review tool is on `PATH`, run it before pushing a code change and fix its blockers and majors first. If none is installed, skip silently.

### MCP tool failures

When a call through mcpproxy (the Buildkite MCP for CI logs, for example) fails with `Server '<name>' is not connected (state: Pending Auth)`:

1. If you have not yet run the helper for `<name>` in this watch, run `bash ${CLAUDE_PLUGIN_ROOT}/scripts/mcp-reconnect.sh --server <name>` once and retry the failed call once, following `${CLAUDE_PLUGIN_ROOT}/docs/mcp-reconnect.md`.
2. Remember that you ran it for `<name>`. Never run it again for the same server in this watch, whatever the outcome; the helper also refuses to restart a server twice within its cooldown, so a second watcher event cannot cause a restart loop.
3. If the outcome is not `reconnected`, `healthy` or `connecting`, or the retry fails again, tell the user once what the helper reported (including `action`, such as a browser sign-in) and treat the CI diagnosis that needed the call as unknown. Do not ask the user to restart mcpproxy; never restart it yourself.

### Comments

Only unresolved Blocker and Major findings are worked. Minor findings and nits are listed in one summary reply and left untouched, unless the fix is tiny and clearly correct.

1. Read the thread in context (`gh api repos/<repo>/pulls/<n>/comments`). Skip threads already resolved or already replied to by me.
2. Valid, with a clear and small fix (rename, typo, missing test, missing null check): make the change, then reply with the commit short SHA (`gh api repos/<repo>/pulls/<n>/comments/<id>/replies`), then resolve the thread (`resolveReviewThread` GraphQL mutation).
3. Clearly not valid (the finding is factually wrong about the code, or already handled): make no code change; reply with the reasoning in one or two lines, and leave the thread open for the reviewer to resolve.
4. Design disagreements, large changes, or anything where validity is a judgment call or confidence is mixed: do not edit and do not reply. Report it in the session with a proposed response and wait. A pending-review 422 on `/replies` means the pending review must be deleted first.
5. Automated reviewer findings: treat Major and Blocker as real work. Treat Minor as optional.
6. Group several comments from one round into a single commit and push.

### Up-to-date policy

Some repos only allow a merge when the branch is up to date with its base. Updating such a branch re-runs CI and invalidates the last green run, so it is only worth doing when something will actually merge it.

A `BEHIND` branch is updated only when all three hold: the repo requires an up-to-date branch, auto-merge is already on (`gh pr view --json autoMergeRequest` is non-null), and the PR is not a draft that is blocked for another reason. Otherwise do nothing, and say once per watch: "Behind base; will need an update before it can merge. Waiting on auto-merge." A `CONFLICT` is handled regardless, since it blocks the merge on its own.

Does the repo require it? Look up `<owner/repo>@<base>` in `${CLAUDE_PLUGIN_DATA}/repo-policy.json`, an object keyed that way with `{ "requireUpToDate": true|false|null, "source": "ruleset"|"protection"|"unknown", "checkedAt": "YYYY-MM-DD" }`. On a miss or an entry older than 30 days, query and write the result back (read the file, change one key, write it whole; create it if missing):

1. `gh api repos/<repo>/rules/branches/<base>`: needs only read access. `true` when a `required_status_checks` rule has `parameters.strict_required_status_checks_policy: true`.
2. If that finds no such rule, `gh api repos/<repo>/branches/<base>/protection --jq .required_status_checks.strict`. This often returns 403 or 404 without admin rights; treat that as no answer, not as `false`.
3. If neither answers, record `null` / `unknown` and treat a `BEHIND` merge state together with auto-merge being on as the signal.

A cached `false` is re-queried if `BEHIND` shows up anyway. The file is user-owned and never committed.

### Update from base (`CONFLICT` / `BEHIND`)

1. Fetch. If the PR has no reviews yet and only I have pushed to the branch, rebase onto the base (linear history); otherwise merge the base in (keeps approvals). Never force-push a branch that already has reviews.
2. Classify every conflicting hunk before touching it.
   - Resolve on your own only when every hunk is a version line, a changelog entry, a lockfile, an import, or two additions in the same spot that don't interact.
   - Stop and ask when any hunk touches logic or behavior (source, tests, config shape, skill text), when you can't tell what each side intended, or when a check in step 4 fails. Report the hunks and wait.
3. Resolve the simple ones.
   - Edit conflict markers with the `Edit` tool. Do not use `git checkout --theirs/--ours`, `git restore` or `git checkout -- <path>`: they overwrite whole files, dropping edits that never conflicted, and they always prompt.
   - A version collision (the base already took the number this PR bumped to): resolve `package.json` and `package-lock.json` by taking the base's version with `Edit`, then run `npm version <next> --no-git-tag-version` so both files stay in sync. Keep both changelog entries, newest version on top.
   - Commit the resolution with `git commit -F <file>`.
4. Verify before pushing; a resolved conflict is not a correct one.
   - No conflict markers remain, and the chosen version is above the base's.
   - `git diff <base>` touches only this PR's own files, and the changelog holds only this PR's entries. For a stacked PR the base is its parent branch.
   - `git rerere` can silently replay an earlier resolution: re-check any version or changelog it applied.
   - The affected tests pass.
5. Push (`--force-with-lease` after a rebase only).
   - `git fetch`, `git merge`, `git rebase` and `git push` can fail inside the sandbox because it hides SSH credentials. Retry the same command with `dangerouslyDisableSandbox: true` rather than working around it.

## Status block

`bash ${CLAUDE_PLUGIN_ROOT}/skills/pr-steward/scripts/status.sh <owner/repo> <pr> <deadline-epoch>` is read-only. It prints a table of auto-merge, draft state, whether the repo requires an up-to-date branch and whether the branch is, CI counts, approval and thread counts, each with a status mark (`OK` clear, `WAIT` in progress, `YOU` waiting on me, `FIX` the steward must fix it). Auto-merge is shown as a neutral state and never blocks. A failing Buildkite build is shown according to the verdict recorded for it (`ci-verdicts.tsv` in the plugin data directory, 24 hours, ignored once the check's description changes). A `flaky` build adds a `Needs manual retry` line under `Left to do` with a short link to the build, the reason, a note that the steward cannot retry, and, when `BUILDKITE_API_TOKEN` is set, a `Stuck in waiting` line naming jobs left waiting behind the failure. A `real` build shows as `Failing build`, being fixed, and a build with no verdict shows as `Failing build`, not analysed yet. When nothing is left for the steward to do it prints a `GOOD TO GO` banner, with whatever still waits on me (approval, approval gates, promoting the draft, a behind branch that needs auto-merge on before the steward will update it).

Call it with no layout flags. The output is a box-drawing table with emoji marks; from a Bash tool call it is capped at 80 columns with a bare URL, and long cells wrap inside their column. `--width N` (or `PR_STEWARD_WIDTH`) changes the width. `--plain` swaps the box characters and emoji for ASCII; use it only if the table renders badly.

Print it as described in Showing the user: unmodified inside a fenced code block, never paraphrased, and fence the `GOOD TO GO` banner the same way.

What blocks `GOOD TO GO`: a failing or still-running non-gate check, a conflict, a branch that is behind when the repo requires it and auto-merge is on, an unresolved bot thread labeled Blocker or Major (or with no recognizable label), and `CHANGES_REQUESTED`. Minor and nit bot threads and open human threads do not block on their own; human feedback counts through the approval decision. Label patterns can be overridden with `PR_STEWARD_BLOCKING_RE` and `PR_STEWARD_MINOR_RE`.

## 3. Reporting

- One short line per action taken ("Fixed lint in `x.ts`, pushed abc123", "Replied to @user, thread resolved"), written in your reply, not only in a tool call or commit message.
- On `blocked` or needs-human: `PushNotification` (if available) with the PR number and the one-line reason, then keep watching unrelated events.
- `status` and the final summary list: time left, actions taken, items waiting on me.

## Related

- `${CLAUDE_PLUGIN_DATA}/mcp-reconnect.tsv` records when `scripts/mcp-reconnect.sh` last restarted an mcpproxy server, so no server is restarted twice inside its cooldown. Written by the script, safe to delete.
- `${CLAUDE_PLUGIN_DATA}/repo-policy.json` caches which repo and base branch pairs require an up-to-date branch (see Up-to-date policy). Written by the skill, safe to delete.
- `${CLAUDE_PLUGIN_DATA}/gates.txt` lists approval-gate checks (never fixed). It is optional, user-owned and survives plugin updates. Create it when a new gate is confirmed, one glob per line. `gates.example.txt` next to this file is the template.
