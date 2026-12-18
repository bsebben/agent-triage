---
name: pr-explain
description: Explain a PR as a starting point for a review — what it does, why, how, its impact, whether the description matches the diff, and the evidence it works. Use when I say "explain this PR", "walk me through this PR", "brief me on this PR", or before I start reviewing one. Accepts a PR URL or number; defaults to the current branch's PR.
---

# PR Explain

Briefs me on a PR before I review it. Assume I'm new to the codebase: define any unusual terms or acronyms the first time they appear. It reports what it finds; it doesn't review line by line, give a verdict, or change anything.

## Arguments

- `<PR url | number>` — optional; defaults to the current branch's PR (`gh pr view`).
- `--inline` — print the briefing in this session instead of showing a page.
- `--dispatch` — hand the work to a new cmux workspace so this session doesn't read the PR or print anything.

## 1. Pick the mode

1. `--inline`: go to section 2 and print the briefing here.
2. `--dispatch`: dispatch (below), unless not in cmux.
3. Neither flag: go to section 2, then section 3.

For modes 2 and 3, if `$CMUX_WORKSPACE_ID` is unset or `cmux ping` fails, say "Not inside cmux, printing the briefing here" and treat it as `--inline`.

### Dispatch

Start a separate session for the briefing, so this one isn't loaded with the PR and doesn't print it.

1. Resolve the PR to a URL: `gh pr view <arg> --json url -q .url`. If there is no PR, say so and stop.
2. Pick the directory: the current one if it is a checkout of the PR's repo, else `~/workspace/<repo>` if it exists, else the current one.
3. Start the session. It stays open, so I can ask it questions:
   ```bash
   cmux new-workspace --name "PR <number> briefing" --cwd <directory> \
     --command "claude \"/agent-triage:pr-explain <url>\""
   ```
   Leave `--focus` off so I stay where I am.
4. Reply with one line: the workspace ref and that the briefing will open in a browser pane there. Don't wait for it, subscribe to it or poll it.

## 2. Load context and write the briefing

1. Read the PR with `gh pr view <arg>` and the diff with `gh pr diff <arg>`, plus the commits, CI status and review comments. For a diff too large to read whole, read the file list and stats first, then the files that carry the change; say in the briefing that the rest was skimmed.
2. If there's a linked ticket, read it and its parent story or epic with whichever issue-tracker tool is available. If you can't reach the ticket, say so rather than guessing at the motivation.
3. Read the surrounding code, README, CLAUDE.md and AGENTS.md when you need them to understand or define something.

Cover these under short headings:

- **What it does**: the behavior change, in plain language.
- **Why**: the motivation, from the description, ticket and commits. If it isn't stated anywhere, say "not stated".
- **How**: the approach and key files. Call out anything non-obvious.
- **Impact**: what this touches and what could break.
- **Description vs. code**: does the PR text match the diff? Note anything in the diff the description doesn't mention.
- **Evidence it works**: manual testing the author reports, tests added or changed (unit, system, etc.), CI, and what looks untested. Name specific gaps; don't give a rating.
- **Open questions**: only if there are obvious ones, such as something the code silently drops or skips, or an obvious alternative the diff or description hints at. Omit this section otherwise.

Check each claim against the code and word it by what the code actually does.

## 3. Show it as a page

1. Fill in `template.html` (next to this file) with the briefing. Keep its structure and styles, and use its `pass`, `fail` and `wait` tags for CI results. Escape `<`, `>` and `&` in anything quoted from the PR, ticket or code, and add no scripts or external resources.
2. Write the page with the Write tool to `$TMPDIR/pr-<number>-briefing.html`. Never write it into a repo.
3. Open it beside this session: `cmux browser open file://<path>`. The pane splits into this workspace without taking focus.
4. If the open fails, print the briefing here instead.
5. Do not print the briefing. Reply with one line: "Briefing open in the browser pane. Ask me anything, or I can walk you through the files." Keep the PR, diff, ticket and briefing in context and answer my questions from them, re-reading code when needed.

## Writing rules

- Aim for one screen (about 200 words) and never more than two. Cut true but minor detail rather than being exhaustive.
- Lead with what matters: the first sentence must carry new information, not restate the request.
- Write for a reader with none of your context.
- Use bullets only for parallel items, and bold sparingly.
- No closing summary that repeats what was just said.
- Trim your draft once before showing it.

## 4. Afterward

With `--inline`, offer to walk me through the files in more detail.
