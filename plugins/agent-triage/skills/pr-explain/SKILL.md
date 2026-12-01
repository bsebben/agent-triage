---
name: pr-explain
description: Explain a PR as a starting point for a review — what it does, why, how, its impact, whether the description matches the diff, and the evidence it works. Use when I say "explain this PR", "walk me through this PR", "brief me on this PR", or before I start reviewing one. Accepts a PR URL or number; defaults to the current branch's PR.
---

# PR Explain

Briefs me on a PR before I review it. Assume I'm new to the codebase: define any unusual terms or acronyms the first time they appear. It reports what it finds; it doesn't review line by line, give a verdict, or change anything.

## Arguments

- `<PR url | number>` — optional; defaults to the current branch's PR (`gh pr view`).

## 1. Load context

1. Read the PR with `gh pr view <arg>` and the diff with `gh pr diff <arg>`, plus the commits, CI status and review comments.
2. If there's a linked ticket, read it and its parent story or epic with whichever issue-tracker tool is available. If you can't reach the ticket, say so rather than guessing at the motivation.
3. Read the surrounding code, README, CLAUDE.md and AGENTS.md when you need them to understand or define something.

## 2. Write the briefing

Cover these under short headings:

- **What it does**: the behavior change, in plain language.
- **Why**: the motivation, from the description, ticket and commits. If it isn't stated anywhere, say "not stated".
- **How**: the approach and key files. Call out anything non-obvious.
- **Impact**: what this touches and what could break.
- **Description vs. code**: does the PR text match the diff? Note anything in the diff the description doesn't mention.
- **Evidence it works**: manual testing the author reports, tests added or changed (unit, system, etc.), CI, and what looks untested. Name specific gaps; don't give a rating.
- **Open questions**: only if there are obvious ones, such as something the code silently drops or skips, or an obvious alternative the diff or description hints at. Omit this section otherwise.

Check each claim against the code and word it by what the code actually does.

## Writing rules

- Aim for one screen (about 200 words) and never more than two. Cut true but minor detail rather than being exhaustive.
- Lead with what matters: the first sentence must carry new information, not restate the request.
- Write for a reader with none of your context.
- Use bullets only for parallel items, and bold sparingly.
- No closing summary that repeats what was just said.
- Trim your draft once before showing it.

## 3. Afterward

Offer to walk me through the files in more detail.
