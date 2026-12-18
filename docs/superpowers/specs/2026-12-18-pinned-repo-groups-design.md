# Pinned repo groups

## Intent

Several agents often run in one repo at once, and each pinned workspace takes its own pill. Pinning a repo collapses all of that repo's workspaces into a single group pill so they stop taking up room.

## Goals

- Pin a repo from a workspace card. One group pill, with a count, stands in for every workspace in that repo, worktrees included.
- Workspaces opened later in that repo join the group automatically.
- Individual workspace pins keep working as today, for workspaces whose repo isn't pinned.

## Non-goals

- Hand-picked groups that mix repos or cover only some of a repo's workspaces.
- A config.json field for pinned repos.

## Approaches

- **A. Set of pinned repo roots, membership derived on each state build (chosen).** New workspaces join with no extra bookkeeping.
- B. Stamp a flag on each workspace when the repo is pinned. Workspaces opened later would not join.
- C. List repos in `config.json`. No UI, and it needs a config migration.

## Design

- The queue stores a set of pinned repo roots and saves it with the rest of the queue. A "pin repo" / "unpin repo" action on a workspace card uses the repo root resolved by `src/worktree.js`, and `POST /api/pin-repo` and `/api/unpin-repo` mirror `/api/pin` and `/api/unpin`.
- Pinning a repo clears the individual `pinned` flag on every workspace in that repo, so the group absorbs them. Unpinning the repo does not restore those pins: the workspaces become unpinned.
- When state is built, a workspace whose repo root is in the set belongs to that repo's group. If one is individually pinned afterwards, the group still wins and it stays in the group, so no separate pill appears.
- The pinned strip shows the group pill as `<repo> · <n>`. Clicking it expands the member workspaces, and clicking a member focuses it in cmux.
- Group members stay out of the pending counts, as pinned workspaces do today, but they count toward the session limit, so pinning a repo never frees session slots. The group pill shows a badge when any member is waiting on the user.
- A pinned repo with no open workspaces stays on the strip as a dimmed pill with a count of 0 and no attention badge. Expanding any group, empty or not, shows New Session and New Terminal buttons that start at the repo root, and an Unpin repo button. A workspace opened in that repo joins the group automatically. The new-workspace buttons are disabled at the workspace limit.
- Group members go to the front of the cmux tab order with the other pinned workspaces.
- The dashboard host workspace cannot be pinned, and cannot join a group.

## Left to the builder

- The group pill's visual styling, the expand/collapse interaction details, and the icon for "pin repo".
- Version bump, changelog entry and tests, per the project's rules.
