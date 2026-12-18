# Pinned Repo Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user pin a repo so every workspace in it collapses into one group pill in the Workspaces tab's pinned strip.

**Architecture:** The queue keeps a set of pinned repo roots (saved with the queue). A workspace belongs to a group when its `repoRoot` is in that set, so membership is derived from existing item data and new worktrees join without bookkeeping. Group members are excluded from `items()` the same way individually pinned items are, and surfaced through a new `pinnedRepoGroups()`.

**Tech Stack:** Node ESM, `node:test`, vanilla JS frontend with no build step.

**Spec:** `docs/superpowers/specs/2026-12-18-pinned-repo-groups-design.md`

## Global Constraints

- This repo is public: tests and examples use generic names (`my-project`, `/home/user/my-project`), never real repo or team names.
- Branch name is `bsebben/<slug>`, created with `git mbs pinned-repo-groups`. The PR is a draft with a conventional-commit title, e.g. `feat(workspaces): pin a repo as a group`.
- Every PR bumps the version with `npm version minor --no-git-tag-version` (new feature) and adds a `CHANGELOG.md` entry; `npm run version-check` must pass.
- No config shape change, so no config migration.
- No comments describing history or what was replaced; comments explain why only.
- The dashboard host workspace can never be pinned and can never join a group.

## Review Focus

- Host workspace sits in a pinned repo (the dashboard's own repo is the main use case): it stays out of the group. Tested in Task 1.
- Dismissed workspace in a pinned repo: stays in Dismissed and does not count toward the group. Tested in Task 1.
- Pinned repo with no open workspaces: no group is returned, and the pin survives save/load so the group returns later. Tested in Task 1.
- Workspace with no `repoRoot`: `pinRepo(null)` and `pinRepo("")` are ignored and the endpoint returns 400. Tested in Tasks 1 and 2.
- Group member closes or is renamed before the next poll: the pill count and member titles update. Tested in Task 3.
- Repo or workspace names containing HTML characters are escaped in the pill, tooltip and expanded list. Tested in Task 3.

## File Structure

- `src/queue.js`: pinned repo set, group membership, `pinnedRepoGroups()`, persistence.
- `src/server.js`: `pinnedRepos` in the pushed state, `/api/pin-repo` and `/api/unpin-repo`.
- `src/monitor.js`: group members take part in stale removal and ID-rotation handling; tab order.
- `public/app.js`, `public/tab-workspaces.js`, `public/style.css`: group pill, expansion, pin/unpin repo actions, optimistic close/rename.
- `test/queue.test.js`, `test/monitor.test.js`, new `test/pinned-repo-strip.test.js`.

---

### Task 1: Queue model

**Files:**
- Modify: `src/queue.js`
- Test: `test/queue.test.js`

**Interfaces:**
- Produces on `Queue`:
  - `pinRepo(repoRoot: string): void` ignores non-string or empty input; otherwise adds the root to the set and clears `pinned` on every item whose `repoRoot` matches.
  - `unpinRepo(repoRoot: string): void` removes it from the set and leaves the items as they are.
  - `groupMemberItems(): Item[]` returns non-dismissed, non-host items whose `repoRoot` is in the set.
  - `pinnedRepoGroups(): Array<{ repoRoot: string, title: string, attention: number, items: Item[] }>` returns only repos with at least one member. `title` is `basename(repoRoot)`. `attention` counts members whose category is not in `NON_PENDING`. Groups sort by title, and members by `workspaceTitle` then `workspaceId`, like `pinnedItems()`.
- Changes: `items()` and `pinnedItems()` exclude group members. `pin(id)` does nothing for a group member. `stats().pinned` counts individual pins plus group members. `save` and `load` carry `pinnedRepos: string[]` and tolerate its absence.

- [ ] **Step 1: Write failing tests** in a new `describe("pinned repos")` block in `test/queue.test.js`. Items use `repoRoot: "/home/user/my-project"` for two worktrees (`W1`, `W2`), `/home/user/other` for `W3`, and a host item (`isHost: true`) in `my-project`. Assert:
  - after `pinRepo("/home/user/my-project")`, `items()` holds only `W3`, and `pinnedRepoGroups()` is one group titled `my-project` with items `W1`, `W2` (host excluded) and `attention` equal to the count of permission/idle members;
  - an individually pinned `W1` has `pinned === false` after `pinRepo`, and `pinnedItems()` is empty;
  - `pin("A")` on a member leaves `pinnedItems()` empty;
  - a dismissed member is in `dismissedItems()` and not in the group;
  - an upsert for a new workspace with the same `repoRoot` joins the group with no further call;
  - `unpinRepo` returns members to `items()` and they stay unpinned;
  - removing every member makes `pinnedRepoGroups()` empty, and a later upsert in that repo brings the group back;
  - `pinRepo(null)`, `pinRepo("")` and `pinRepo(42)` change nothing;
  - `stats().pinned` equals individual pins plus members, and members are absent from `stats().total` and `stats().pending`;
  - save then load into a fresh `Queue` (follow the existing temp-file pattern in this file) keeps the pinned repos, and loading a file without `pinnedRepos` works.

- [ ] **Step 2: Run** `node --test test/queue.test.js`. Expected: the new tests FAIL with `queue.pinRepo is not a function`.

- [ ] **Step 3: Implement** the interface above in `src/queue.js`. Keep a private `#pinnedRepos = new Set()` and a private `#isGroupMember(item)` used by `items()`, `pinnedItems()`, `pin()` and `groupMemberItems()`. Import `basename` from `node:path`.

- [ ] **Step 4: Run** `node --test test/queue.test.js`. Expected: PASS, including the existing pinning tests.

- [ ] **Step 5: Commit** `feat(queue): pin repos as groups`.

---

### Task 2: Server endpoints and monitor

**Files:**
- Modify: `src/server.js` (`getFullData` near line 119; endpoints beside `/api/pin` near line 699)
- Modify: `src/monitor.js` (rotation and stale-removal loops around lines 291-318; `#syncTabOrder` around line 370)
- Test: `test/monitor.test.js`

**Interfaces:**
- Consumes: `Queue.pinRepo`, `Queue.unpinRepo`, `Queue.groupMemberItems`, `Queue.pinnedRepoGroups` from Task 1.
- Produces: pushed state gains `pinnedRepos: ReturnType<Queue["pinnedRepoGroups"]>`. `POST /api/pin-repo` and `POST /api/unpin-repo` take `{ repoRoot: string }`, call the queue, `broadcast()`, and return `{ ok: true }`. A missing or non-string `repoRoot` returns HTTP 400 with `{ error }`.

- [ ] **Step 1: Write failing monitor tests** in `test/monitor.test.js`, following the style of the existing pinned tests near line 441:
  - a group member whose workspace is no longer reported by cmux is removed from the queue;
  - a member whose notification ID rotates ends up as one member, not two;
  - `#syncTabOrder` puts group members right after individually pinned workspaces and before the unpinned groups (follow how the existing tab-order tests assert the order passed to `reorderWorkspaces`).

- [ ] **Step 2: Run** `node --test test/monitor.test.js`. Expected: the new tests FAIL.

- [ ] **Step 3: Implement.** In `monitor.js`, the rotation loop and the stale-removal loop iterate `[...queue.items(), ...queue.groupMemberItems()]`, and `desiredIds` includes `queue.pinnedRepoGroups().flatMap((g) => g.items.map((i) => i.workspaceId))` after the pinned items. In `server.js`, add `pinnedRepos` to `getFullData` and the two endpoints, mirroring `/api/pin` and returning 400 on invalid input. Group members stay out of `getSessionCount`, which already iterates `items()`.

- [ ] **Step 4: Run** `npm test`. Expected: all PASS.

- [ ] **Step 5: Commit** `feat(server): pin-repo endpoints and monitor handling for group members`.

---

### Task 3: Dashboard UI

**Files:**
- Modify: `public/app.js` (initial `state`; `applyCloses`; `applyRenames`)
- Modify: `public/tab-workspaces.js` (`renderWorkspaces` empty-state check; `renderPinnedStrip`; `renderCard`; new `pinRepo` and `unpinRepo`)
- Modify: `public/style.css` (beside `.pin-pill`)
- Test: new `test/pinned-repo-strip.test.js`

**Interfaces:**
- Consumes: `state.pinnedRepos` from Task 2; `apiPost("pin-repo" | "unpin-repo", { repoRoot })`.
- Produces: `renderPinnedStrip(pinned: Item[], pinnedRepos: Group[]): string`, and `pinRepo(repoRoot)` / `unpinRepo(repoRoot)` client functions.

- [ ] **Step 1: Write a failing test** using the `node:vm` sandbox approach from `test/pulls-row-order.test.js`, loading `public/tab-workspaces.js` with stubbed globals (add stubs only for what the file needs at load time). Assertions on `renderPinnedStrip([], [group])`:
  - the pill shows `my-project` and the member count, and has `title` equal to the repo root;
  - an attention badge element appears only when `group.attention > 0`;
  - members are not rendered until the repo is expanded; after calling the expand toggle for that repo, each member renders as a card, with an "Unpin repo" button on the group header;
  - a repo name of `<b>x</b>` and a member title of `"><img>` render escaped;
  - with `pinned` and `pinnedRepos` both empty the function returns `""`.
  Add a second test for `renderCard`: a non-host item with `repoRoot` gets a "Pin repo" icon calling `pinRepo(this.dataset.repoRoot)`, an item without `repoRoot` does not, a host item does not, and a group member card has no individual pin icon.

- [ ] **Step 2: Run** `node --test test/pinned-repo-strip.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - Keep the expanded repos in an in-memory `Set` named `expandedPinnedRepos`, toggled by clicking the group pill. The expanded list sits below the pills inside `.pinned-strip`, with a header showing the repo name and an "Unpin repo" button, followed by member cards.
  - The pill reuses the `.pin-pill` look with `title="<repoRoot>"`, text `<repo> · <n>`, and a `.pin-attention` badge when `attention > 0`.
  - `renderWorkspaces` treats `pinnedRepos.length > 0` as content for the empty-state check, and passes both lists to `renderPinnedStrip`.
  - `renderCard` gets a "Pin repo" icon beside Pin for non-host, non-dismissed items that have `repoRoot`. The `repoRoot` goes in a `data-repo-root` attribute, never inline in the handler.
  - `applyCloses` and `applyRenames` also update `state.pinnedRepos` members, drop emptied groups, and recompute each group's member count from `items.length`.
  - Initial `state` in `app.js` gains `pinnedRepos: []`.

- [ ] **Step 4: Run** `npm test`. Expected: all PASS.

- [ ] **Step 5: Manual check.** Start the dashboard from the worktree in a cmux pane (`npm start`), open two workspaces in one repo, pin the repo from a card, and confirm one pill with a count, expansion, focus-on-click, an attention badge when an agent waits, and unpin. Report anything you could not check.

- [ ] **Step 6: Commit** `feat(workspaces): group pill for pinned repos`.

---

### Task 4: Version, changelog, spec

**Files:**
- Modify: `package.json`, `package-lock.json` (via `npm version minor --no-git-tag-version`), `CHANGELOG.md`
- Add: `docs/superpowers/specs/2026-12-18-pinned-repo-groups-design.md` and this plan, so they ship with the PR

- [ ] **Step 1:** Run `npm version minor --no-git-tag-version`, then add a `## [x.y.z] - 2026-12-18` entry under `### Added`: "Pin a repo to collapse all of its workspaces into one group pill in the pinned strip."
- [ ] **Step 2:** Run `npm test && npm run version-check`. Expected: both pass.
- [ ] **Step 3: Commit** `chore: bump version for pinned repo groups`.
- [ ] **Step 4:** Push, then open the draft PR with `git prc` and `/task-pr`, as the project instructions say.
