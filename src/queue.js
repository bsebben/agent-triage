// src/queue.js
import { writeFile, readFile } from "node:fs/promises";
import { basename } from "node:path";

const PRIORITY = { permission: 0, idle: 1, running: 2, terminal: 3 };
const NON_PENDING = new Set(["running", "terminal"]);

import { homedir } from "node:os";

const HOME = homedir();

// Tiebreak for equal-priority/equal-dismissedAt items. `item.id` can rotate
// (synthetic ↔ notification handoff) without the underlying workspace's
// state changing, so sorting by it would reorder ties for no real reason —
// `workspaceId` is the one thing that stays constant for a given workspace.
function compareByWorkspaceId(a, b) {
  return (a.workspaceId || "").localeCompare(b.workspaceId || "");
}

function compareByTitle(a, b) {
  return (a.workspaceTitle || "").localeCompare(b.workspaceTitle || "", undefined, { sensitivity: "base" }) || compareByWorkspaceId(a, b);
}

// Tiebreak piece for sorting host-flagged items after everything else in items().
function hostRank(isHost) {
  return isHost ? 1 : 0;
}

function dirLabel(dir) {
  if (!dir || dir === HOME) return "~";
  if (dir.startsWith(HOME + "/")) return "~/" + dir.slice(HOME.length + 1);
  return dir;
}

export class Queue {
  #items = new Map();
  #recentDirs = new Map();
  #pinnedRepos = new Set();
  static MAX_RECENT_DIRS = 20;

  // Membership is derived from the item's repoRoot on every read, so a
  // workspace opened later in a pinned repo joins its group without a call.
  #isGroupMember(item) {
    return !item.dismissed && !item.isHost && !!item.repoRoot && this.#pinnedRepos.has(item.repoRoot);
  }

  upsert(item) {
    const existing = this.#items.get(item.id);
    this.#items.set(item.id, {
      ...existing,
      ...item,
      dismissed: existing?.dismissed || false,
      dismissedAt: existing?.dismissedAt || null,
      pinned: existing?.pinned || false,
      awaiting: existing?.awaiting || false,
      updatedAt: Date.now(),
      createdAt: existing?.createdAt || Date.now(),
    });
  }

  dismiss(id) {
    const item = this.#items.get(id);
    if (item) {
      this.#items.set(id, { ...item, dismissed: true, dismissedAt: Date.now(), pinned: false, awaiting: false });
    }
  }

  // Pinned and dismissed are mutually exclusive: pinning something in the
  // Dismissed drawer moves it out, and dismissing a pinned item unpins it.
  pin(id) {
    const item = this.#items.get(id);
    if (item && !item.isHost && !this.#isGroupMember(item)) {
      this.#items.set(id, { ...item, pinned: true, dismissed: false, dismissedAt: null });
    }
  }

  unpin(id) {
    const item = this.#items.get(id);
    if (item) {
      this.#items.set(id, { ...item, pinned: false, awaiting: false });
    }
  }

  // The group absorbs individual pins in the repo, and unpinning the repo
  // does not bring them back.
  pinRepo(repoRoot) {
    if (typeof repoRoot !== "string" || !repoRoot) return;
    this.#pinnedRepos.add(repoRoot);
    for (const [id, item] of this.#items) {
      if (item.repoRoot === repoRoot && item.pinned) {
        this.#items.set(id, { ...item, pinned: false });
      }
    }
  }

  unpinRepo(repoRoot) {
    this.#pinnedRepos.delete(repoRoot);
    for (const [id, item] of this.#items) {
      if (item.repoRoot === repoRoot && item.awaiting && !item.pinned) {
        this.#items.set(id, { ...item, awaiting: false });
      }
    }
  }

  // Only meaningful on pinned items: the pill's "waiting on you" badge. Set
  // when the agent stops for the user while they aren't looking, cleared once
  // they look.
  setAwaiting(id, awaiting) {
    const item = this.#items.get(id);
    if (item && item.awaiting !== awaiting) {
      this.#items.set(id, { ...item, awaiting });
    }
  }

  clearAwaitingForWorkspace(workspaceId) {
    let cleared = false;
    for (const item of this.#items.values()) {
      if (item.workspaceId === workspaceId && item.awaiting) {
        this.#items.set(item.id, { ...item, awaiting: false });
        cleared = true;
      }
    }
    return cleared;
  }

  remove(id) {
    this.#items.delete(id);
  }

  restore(id) {
    const item = this.#items.get(id);
    if (item) {
      this.#items.set(id, { ...item, dismissed: false, dismissedAt: null });
    }
  }

  get(id) {
    return this.#items.get(id);
  }

  items() {
    return [...this.#items.values()]
      .filter((i) => !i.dismissed && !i.pinned && !this.#isGroupMember(i))
      .sort(
        (a, b) =>
          (PRIORITY[a.category] ?? 99) - (PRIORITY[b.category] ?? 99) ||
          hostRank(a.isHost) - hostRank(b.isHost) ||
          compareByWorkspaceId(a, b)
      );
  }

  dismissedItems() {
    return [...this.#items.values()]
      .filter((i) => i.dismissed)
      .sort((a, b) => (b.dismissedAt || 0) - (a.dismissedAt || 0) || compareByWorkspaceId(a, b));
  }

  pinnedItems() {
    return [...this.#items.values()]
      .filter((i) => i.pinned && !this.#isGroupMember(i))
      .sort(compareByTitle);
  }

  groupMemberItems() {
    return [...this.#items.values()].filter((i) => this.#isGroupMember(i));
  }

  // Spans items(), pinnedItems() and pinned repo groups, so pinning never
  // frees a slot under config.maxSessions. The host isn't a user session.
  sessionCount() {
    const ids = new Set();
    for (const item of this.#items.values()) {
      if (!item.dismissed && !item.isHost) ids.add(item.workspaceId);
    }
    return ids.size;
  }

  pinnedRepoGroups() {
    // Every pinned repo gets a group, even with no open workspaces, so the
    // pill stays available for starting a new one there.
    const groups = new Map();
    for (const repoRoot of this.#pinnedRepos) {
      groups.set(repoRoot, { repoRoot, title: basename(repoRoot), attention: 0, awaiting: 0, items: [] });
    }
    for (const item of this.groupMemberItems()) {
      const group = groups.get(item.repoRoot);
      group.items.push(item);
      if (!NON_PENDING.has(item.category)) group.attention++;
      if (item.awaiting && !item.workspaceSelected) group.awaiting++;
    }
    return [...groups.values()]
      .map((g) => ({ ...g, items: g.items.sort(compareByTitle) }))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || a.repoRoot.localeCompare(b.repoRoot));
  }

  get recentDirCount() {
    return this.#recentDirs.size;
  }

  // The dashboard's own host workspace. It is shown as a dedicated control
  // rather than in a group, so it never appears in grouped().
  hostItem() {
    return [...this.#items.values()].find((i) => i.isHost) ?? null;
  }

  grouped(maxRecent = 4) {
    const groups = new Map();
    // The real directory the host would have grouped under — tracked so that
    // directory never gets mistaken for "recently closed" below just because
    // nothing *else* is active there (the host itself still is).
    let hostDirLabel = null;
    for (const item of this.items()) {
      // Groups by repo root when the workspace is inside a git repo, so
      // worktrees of the same repo share a group with the main checkout —
      // non-repo directories (e.g. a plain ~/workspace shell) keep grouping
      // by directory.
      const rawGroupKey = item.repoRoot || item.workspaceDir || "Unknown";
      const groupKey = dirLabel(rawGroupKey);
      if (item.isHost) {
        hostDirLabel = groupKey;
        continue;
      }
      if (!groups.has(groupKey)) {
        // "New session"/"New terminal" start at the repo root, not at whichever
        // worktree the group's highest-priority item happens to live in — a new
        // session shouldn't silently inherit a worktree the user didn't pick.
        groups.set(groupKey, {
          title: groupKey,
          directory: item.repoRoot || item.workspaceDir || rawGroupKey,
          repoRoot: item.repoRoot || null,
          items: [],
        });
      }
      groups.get(groupKey).items.push(item);
    }

    const now = Date.now();
    for (const [key, group] of groups) {
      this.#recentDirs.set(key, { label: key, directory: group.directory, repoRoot: group.repoRoot, lastSeenAt: now });
    }
    this.#pruneRecentDirs();

    const activeGroups = [...groups.values()].sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
    );

    const recentGroups = [...this.#recentDirs.values()]
      .filter((d) => !groups.has(d.label) && d.label !== hostDirLabel)
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)
      .slice(0, maxRecent)
      .map((d) => ({ title: d.label, directory: d.directory, repoRoot: d.repoRoot || null, items: [], recent: true, lastSeenAt: d.lastSeenAt }));

    return { groups: activeGroups, recentGroups };
  }

  #pruneRecentDirs() {
    if (this.#recentDirs.size <= Queue.MAX_RECENT_DIRS) return;
    const sorted = [...this.#recentDirs.entries()].sort((a, b) => a[1].lastSeenAt - b[1].lastSeenAt);
    while (this.#recentDirs.size > Queue.MAX_RECENT_DIRS) {
      this.#recentDirs.delete(sorted.shift()[0]);
    }
  }

  stats() {
    const active = this.items();
    const dismissed = this.dismissedItems();
    return {
      total: active.length,
      pending: active.filter((i) => !NON_PENDING.has(i.category)).length,
      idle: active.filter((i) => i.category === "idle").length,
      dismissed: dismissed.length,
      pinned: this.pinnedItems().length + this.groupMemberItems().length,
    };
  }

  async save(filePath) {
    const data = {
      items: Object.fromEntries(this.#items),
      recentDirs: Object.fromEntries(this.#recentDirs),
      pinnedRepos: [...this.#pinnedRepos],
    };
    await writeFile(filePath, JSON.stringify(data, null, 2));
  }

  async load(filePath) {
    try {
      const raw = await readFile(filePath, "utf-8");
      const data = JSON.parse(raw);
      if (data.items && typeof data.items === "object" && !Array.isArray(data.items)) {
        for (const [id, item] of Object.entries(data.items)) {
          this.#items.set(id, item);
        }
        if (data.recentDirs) {
          for (const [label, entry] of Object.entries(data.recentDirs)) {
            this.#recentDirs.set(label, entry);
          }
        }
        if (Array.isArray(data.pinnedRepos)) {
          for (const repoRoot of data.pinnedRepos) {
            if (typeof repoRoot === "string" && repoRoot) this.#pinnedRepos.add(repoRoot);
          }
        }
      } else {
        for (const [id, item] of Object.entries(data)) {
          this.#items.set(id, item);
        }
      }
    } catch {
      // No saved state, start fresh
    }
  }
}
