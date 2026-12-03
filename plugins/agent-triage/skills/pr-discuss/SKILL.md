---
name: pr-discuss
description: Talk a PR through without taking action — get a quick status (state, CI, reviews, recent activity, my role) and then discuss whatever I want to ask about. Use when I say "discuss this PR", "talk through this PR", "what's the status of this PR", or "where does this PR stand". Accepts a PR URL or number; defaults to the current branch's PR.
---

# PR Discuss

A conversation about a PR, not a task on it. Starts with a short status so I know where it stands, then follows my lead. It doesn't change anything, and it doesn't run review or fix skills unless I ask.

## Arguments

- `<PR url | number>` — optional; defaults to the current branch's PR (`gh pr view`).

## 1. Load context

1. Read the PR with `gh pr view <arg>` and the diff with `gh pr diff <arg>`, plus its checks and review comments.
2. Inspect the branch's code without checking it out (`gh`, `git show origin/<branch>:<file>`). I may have other work on the current branch, so only check the branch out if we decide the discussion needs it, and ask first.

## 2. Give a status

Keep it to a few lines: open, draft or merged; CI; review status; recent activity; and my role on it (author, reviewer, or neither). Don't review or analyze the code here.

## 3. Ask what I want to discuss

End by asking what I'd like to talk about. If it helps, suggest a few likely next steps for my role and let me pick. For an author that might be updating the description, pushing fixes, addressing review comments, or marking it ready; for a reviewer, leaving comments or running a review tool if one is installed. Don't pick for me.

Then answer my questions from the code and the PR. If I ask for something that changes things, confirm before doing it.
