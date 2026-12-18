// test/queue.test.js
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { unlink, writeFile } from "node:fs/promises";
import { Queue } from "../src/queue.js";

const HOME = homedir();

describe("Queue", () => {
  let queue;

  beforeEach(() => {
    queue = new Queue();
  });

  it("upserts items by notification id", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", subtitle: "Waiting", body: "test" });
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", subtitle: "Waiting", body: "updated" });
    assert.equal(queue.items().length, 1);
    assert.equal(queue.items()[0].body, "updated");
  });

  it("dismisses items", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", subtitle: "Waiting", body: "test" });
    queue.dismiss("A");
    assert.equal(queue.items().length, 0);
  });

  it("returns items sorted by priority", () => {
    queue.upsert({ id: "A", category: "terminal", workspaceId: "W1", body: "" });
    queue.upsert({ id: "B", category: "running", workspaceId: "W2", body: "" });
    queue.upsert({ id: "C", category: "idle", workspaceId: "W3", body: "done" });
    queue.upsert({ id: "D", category: "permission", workspaceId: "W4", body: "approve?" });
    assert.deepEqual(queue.items().map((i) => i.category), ["permission", "idle", "running", "terminal"]);
  });

  it("sorts terminal items below running", () => {
    queue.upsert({ id: "T1", category: "terminal", workspaceId: "W1", body: "" });
    queue.upsert({ id: "R1", category: "running", workspaceId: "W2", body: "" });
    queue.upsert({ id: "P1", category: "permission", workspaceId: "W3", body: "approve?" });
    const items = queue.items();
    assert.equal(items[0].category, "permission");
    assert.equal(items[1].category, "running");
    assert.equal(items[2].category, "terminal");
  });

  it("sorts a host item after a same-category peer, ignoring workspaceId order", () => {
    queue.upsert({ id: "H1", category: "terminal", workspaceId: "A-host", isHost: true, body: "" });
    queue.upsert({ id: "T1", category: "terminal", workspaceId: "Z-other", body: "" });
    // "A-host" would sort before "Z-other" by plain workspaceId comparison —
    // isHost must override that tie-break so the host is still last.
    assert.deepEqual(queue.items().map((i) => i.workspaceId), ["Z-other", "A-host"]);
  });

  it("applies the host tie-break regardless of which category the host item carries", () => {
    // enrichNotification sets isHost independent of category, so the host
    // could in principle surface with any category, not just "terminal".
    queue.upsert({ id: "H1", category: "running", workspaceId: "A-host", isHost: true, body: "" });
    queue.upsert({ id: "R1", category: "running", workspaceId: "Z-other", body: "" });
    assert.deepEqual(queue.items().map((i) => i.workspaceId), ["Z-other", "A-host"]);
  });

  it("breaks priority ties by workspaceId, not insertion order", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W2", body: "" });
    queue.upsert({ id: "B", category: "idle", workspaceId: "W1", body: "" });
    queue.upsert({ id: "C", category: "idle", workspaceId: "W3", body: "" });
    assert.deepEqual(queue.items().map((i) => i.workspaceId), ["W1", "W2", "W3"]);
  });

  it("keeps a stable order across an item ID rotation for the same workspace", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W2", body: "" });
    queue.upsert({ id: "B", category: "idle", workspaceId: "W1", body: "" });
    const before = queue.items().map((i) => i.workspaceId);

    // Simulate a notification ID rotation for W1: remove the old entry and
    // upsert under a new id, as Monitor does when cmux's notification ID
    // changes — the workspace itself hasn't changed, so order shouldn't either.
    queue.remove("B");
    queue.upsert({ id: "B2", category: "idle", workspaceId: "W1", body: "" });

    assert.deepEqual(queue.items().map((i) => i.workspaceId), before);
  });

  it("breaks dismissedAt ties by workspaceId", () => {
    let fakeNow = Date.now();
    const realNow = Date.now;
    Date.now = () => fakeNow;
    try {
      queue.upsert({ id: "A", category: "idle", workspaceId: "W2", body: "" });
      queue.upsert({ id: "B", category: "idle", workspaceId: "W1", body: "" });
      queue.dismiss("A");
      queue.dismiss("B");
      assert.deepEqual(queue.dismissedItems().map((i) => i.workspaceId), ["W1", "W2"]);
    } finally {
      Date.now = realNow;
    }
  });

  it("counts permission and idle as pending, and idle separately", () => {
    queue.upsert({ id: "T1", category: "terminal", workspaceId: "W1", body: "" });
    queue.upsert({ id: "R1", category: "running", workspaceId: "W2", body: "" });
    queue.upsert({ id: "P1", category: "permission", workspaceId: "W3", body: "approve?" });
    queue.upsert({ id: "C1", category: "idle", workspaceId: "W4", body: "done" });
    const stats = queue.stats();
    assert.equal(stats.pending, 2);
    assert.equal(stats.idle, 1);
    assert.equal(stats.total, 4);
  });

  it("groups items by directory path", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, body: "q1" });
    queue.upsert({ id: "B", category: "idle", workspaceId: "W2", workspaceDir: `${HOME}/workspace/web`, body: "q2" });
    queue.upsert({ id: "C", category: "idle", workspaceId: "W3", workspaceDir: `${HOME}/workspace/my-project`, body: "q3" });
    const { groups: grouped } = queue.grouped();
    assert.equal(grouped.length, 2);
    const zp = grouped.find((g) => g.title === "~/workspace/my-project");
    assert.equal(zp.items.length, 2);
  });

  it("exposes the repo root on a repo group and null on a plain directory group", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, repoRoot: `${HOME}/workspace/my-project`, body: "" });
    queue.upsert({ id: "B", category: "idle", workspaceId: "W2", workspaceDir: `${HOME}/workspace/scratch`, body: "" });
    const { groups } = queue.grouped();
    assert.equal(groups.find((g) => g.title === "~/workspace/my-project").repoRoot, `${HOME}/workspace/my-project`);
    assert.equal(groups.find((g) => g.title === "~/workspace/scratch").repoRoot, null);
  });

  it("keeps the repo root on a recent group after its workspaces close", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, repoRoot: `${HOME}/workspace/my-project`, body: "" });
    queue.grouped();
    queue.remove("A");
    const { recentGroups } = queue.grouped();
    assert.equal(recentGroups[0].repoRoot, `${HOME}/workspace/my-project`);
  });

  it("groups worktrees of the same repo with the main checkout", () => {
    queue.upsert({
      id: "A",
      category: "idle",
      workspaceId: "W1",
      workspaceDir: `${HOME}/workspace/my-project`,
      repoRoot: `${HOME}/workspace/my-project`,
      body: "main checkout",
    });
    queue.upsert({
      id: "B",
      category: "idle",
      workspaceId: "W2",
      workspaceDir: `${HOME}/workspace/my-project-worktrees/wt-a`,
      repoRoot: `${HOME}/workspace/my-project`,
      isWorktree: true,
      worktreeName: "wt-a",
      body: "worktree a",
    });
    queue.upsert({
      id: "C",
      category: "idle",
      workspaceId: "W3",
      workspaceDir: `${HOME}/workspace/my-project-worktrees/wt-b`,
      repoRoot: `${HOME}/workspace/my-project`,
      isWorktree: true,
      worktreeName: "wt-b",
      body: "worktree b",
    });
    const { groups } = queue.grouped();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].title, "~/workspace/my-project");
    assert.equal(groups[0].directory, `${HOME}/workspace/my-project`);
    assert.equal(groups[0].items.length, 3);
  });

  it("targets new-session/new-terminal at the repo root even when every item is in a worktree", () => {
    queue.upsert({
      id: "A",
      category: "idle",
      workspaceId: "W1",
      workspaceDir: `${HOME}/workspace/my-project-worktrees/wt-a`,
      repoRoot: `${HOME}/workspace/my-project`,
      isWorktree: true,
      worktreeName: "wt-a",
      body: "worktree a",
    });
    queue.upsert({
      id: "B",
      category: "idle",
      workspaceId: "W2",
      workspaceDir: `${HOME}/workspace/my-project-worktrees/wt-b`,
      repoRoot: `${HOME}/workspace/my-project`,
      isWorktree: true,
      worktreeName: "wt-b",
      body: "worktree b",
    });
    const { groups } = queue.grouped();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].directory, `${HOME}/workspace/my-project`);
  });

  it("keeps grouping plain non-repo folders by directory", () => {
    queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceDir: `${HOME}/workspace`, body: "plain shell" });
    const { groups } = queue.grouped();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].title, "~/workspace");
    assert.equal(groups[0].directory, `${HOME}/workspace`);
  });

  it("counts unique workspace IDs from active items", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", body: "" });
    queue.upsert({ id: "B", category: "idle", workspaceId: "W1", body: "q" });
    queue.upsert({ id: "C", category: "terminal", workspaceId: "W2", body: "" });
    queue.upsert({ id: "D", category: "running", workspaceId: "W3", body: "" });
    const ids = new Set(queue.items().map((i) => i.workspaceId));
    assert.equal(ids.size, 3);
  });

  it("excludes dismissed items from session count", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", body: "" });
    queue.upsert({ id: "B", category: "running", workspaceId: "W2", body: "" });
    queue.dismiss("B");
    const ids = new Set(queue.items().map((i) => i.workspaceId));
    assert.equal(ids.size, 1);
  });

  it("sorts groups alphabetically regardless of item priority", () => {
    queue.upsert({ id: "Z1", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, body: "" });
    queue.upsert({ id: "A1", category: "terminal", workspaceId: "W2", workspaceDir: `${HOME}/workspace/agent-triage`, body: "" });
    queue.upsert({ id: "M1", category: "permission", workspaceId: "W3", workspaceDir: `${HOME}/workspace/middle`, body: "boom" });
    const { groups: initial } = queue.grouped();
    assert.deepEqual(initial.map((g) => g.title), ["~/workspace/agent-triage", "~/workspace/middle", "~/workspace/my-project"]);

    queue.upsert({ id: "M1", category: "idle", workspaceId: "W3", workspaceDir: `${HOME}/workspace/middle`, body: "done" });
    queue.upsert({ id: "A1", category: "permission", workspaceId: "W2", workspaceDir: `${HOME}/workspace/agent-triage`, body: "approve?" });
    const { groups: after } = queue.grouped();
    assert.deepEqual(after.map((g) => g.title), ["~/workspace/agent-triage", "~/workspace/middle", "~/workspace/my-project"]);
  });

  it("keeps the host out of the groups, separate from a real group in its own directory", () => {
    // A real agent workspace can share the host's own repo (e.g. someone
    // working on agent-triage itself, in the same checkout the dashboard
    // runs from) — that stays a normal group, with no host item in it.
    queue.upsert({
      id: "A1",
      category: "running",
      workspaceId: "W1",
      workspaceDir: `${HOME}/workspace/agent-triage`,
      workspaceTitle: "Agent Triage Dashboard Host",
      isHost: true,
      body: "",
    });
    queue.upsert({ id: "A2", category: "running", workspaceId: "W2", workspaceDir: `${HOME}/workspace/agent-triage`, body: "" });
    queue.upsert({ id: "M1", category: "permission", workspaceId: "W3", workspaceDir: `${HOME}/workspace/middle`, body: "boom" });
    const { groups } = queue.grouped();

    assert.deepEqual(groups.map((g) => g.title), ["~/workspace/agent-triage", "~/workspace/middle"]);
    const dirGroup = groups.find((g) => g.title === "~/workspace/agent-triage");
    assert.deepEqual(dirGroup.items.map((i) => i.workspaceId), ["W2"]);
  });

  it("returns the host from hostItem(), or null when there is none", () => {
    assert.equal(queue.hostItem(), null);
    queue.upsert({ id: "R1", category: "running", workspaceId: "W1", body: "" });
    assert.equal(queue.hostItem(), null);
    queue.upsert({ id: "H1", category: "terminal", workspaceId: "HOST", workspaceTitle: "Agent Triage Dashboard Host", isHost: true, body: "" });
    assert.equal(queue.hostItem().workspaceId, "HOST");
  });

  it("produces no group when the host is the only item", () => {
    queue.upsert({ id: "H1", category: "terminal", workspaceId: "HOST", isHost: true, body: "" });
    assert.deepEqual(queue.grouped().groups, []);
  });

  it("does not resurface the host's own directory as a recently-active group once other activity there closes", () => {
    queue.upsert({ id: "R1", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/agent-triage`, body: "" });
    queue.upsert({
      id: "H1",
      category: "terminal",
      workspaceId: "HOST",
      workspaceDir: `${HOME}/workspace/agent-triage`,
      workspaceTitle: "Agent Triage Dashboard Host",
      isHost: true,
      body: "",
    });
    queue.grouped(); // registers "~/workspace/agent-triage" as an active directory (via W1)
    queue.remove("R1"); // W1 closes; only the host is left in that directory now

    const { groups, recentGroups } = queue.grouped();
    assert.equal(groups.some((g) => g.title === "~/workspace/agent-triage"), false, "no bare directory group — the host has its own");
    assert.equal(
      recentGroups.some((g) => g.title === "~/workspace/agent-triage"),
      false,
      "the host itself still occupies that directory, so it's not actually 'recently closed'"
    );
  });

  it("tracks directories seen via grouped()", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, body: "" });
    queue.grouped();
    assert.equal(queue.recentDirCount, 1);
  });

  it("returns recentGroups for directories with no active items", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, body: "" });
    queue.grouped();
    queue.remove("A");
    const { groups, recentGroups } = queue.grouped();
    assert.equal(groups.length, 0);
    assert.equal(recentGroups.length, 1);
    assert.equal(recentGroups[0].title, "~/workspace/my-project");
    assert.equal(recentGroups[0].items.length, 0);
    assert.equal(recentGroups[0].recent, true);
  });

  it("does not duplicate a directory in both groups and recentGroups", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, body: "" });
    queue.grouped();
    const { groups, recentGroups } = queue.grouped();
    assert.equal(groups.length, 1);
    assert.equal(recentGroups.length, 0);
  });

  it("limits recentGroups to maxRecent", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/a`, body: "" });
    queue.upsert({ id: "B", category: "running", workspaceId: "W2", workspaceDir: `${HOME}/workspace/b`, body: "" });
    queue.upsert({ id: "C", category: "running", workspaceId: "W3", workspaceDir: `${HOME}/workspace/c`, body: "" });
    queue.grouped();
    queue.remove("A");
    queue.remove("B");
    queue.remove("C");
    const { recentGroups } = queue.grouped(2);
    assert.equal(recentGroups.length, 2);
  });

  it("shows recentGroups independently of active group count", () => {
    queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/a`, body: "" });
    queue.upsert({ id: "B", category: "running", workspaceId: "W2", workspaceDir: `${HOME}/workspace/b`, body: "" });
    queue.upsert({ id: "C", category: "running", workspaceId: "W3", workspaceDir: `${HOME}/workspace/c`, body: "" });
    queue.grouped();
    queue.remove("C");
    const { recentGroups } = queue.grouped(2);
    assert.equal(recentGroups.length, 1);
  });

  it("sorts recentGroups by most recently active first", () => {
    let fakeNow = Date.now();
    const realNow = Date.now;
    Date.now = () => fakeNow;
    try {
      queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/alpha`, body: "" });
      queue.grouped();
      queue.remove("A");

      fakeNow += 1000;
      queue.upsert({ id: "B", category: "running", workspaceId: "W2", workspaceDir: `${HOME}/workspace/beta`, body: "" });
      queue.grouped();
      queue.remove("B");

      const { recentGroups } = queue.grouped(10);
      assert.equal(recentGroups[0].title, "~/workspace/beta");
      assert.equal(recentGroups[1].title, "~/workspace/alpha");
    } finally {
      Date.now = realNow;
    }
  });

  it("evicts oldest directory when exceeding MAX_RECENT_DIRS", () => {
    const original = Queue.MAX_RECENT_DIRS;
    Queue.MAX_RECENT_DIRS = 3;
    try {
      for (let i = 0; i < 4; i++) {
        queue.upsert({ id: `id${i}`, category: "running", workspaceId: `W${i}`, workspaceDir: `${HOME}/workspace/dir${i}`, body: "" });
        queue.grouped();
        queue.remove(`id${i}`);
      }
      assert.equal(queue.recentDirCount, 3);
      const { recentGroups } = queue.grouped(10);
      const titles = recentGroups.map((g) => g.title);
      assert.ok(!titles.includes("~/workspace/dir0"));
      assert.ok(titles.includes("~/workspace/dir3"));
    } finally {
      Queue.MAX_RECENT_DIRS = original;
    }
  });

  it("persists recentDirs across save/load", async () => {
    const tmpFile = join(tmpdir(), `queue-test-${Date.now()}.json`);
    try {
      queue.upsert({ id: "A", category: "running", workspaceId: "W1", workspaceDir: `${HOME}/workspace/my-project`, body: "" });
      queue.grouped();
      queue.remove("A");
      await queue.save(tmpFile);

      const loaded = new Queue();
      await loaded.load(tmpFile);
      const { recentGroups } = loaded.grouped();
      assert.equal(recentGroups.length, 1);
      assert.equal(recentGroups[0].title, "~/workspace/my-project");
      assert.equal(recentGroups[0].directory, `${HOME}/workspace/my-project`);
    } finally {
      await unlink(tmpFile).catch(() => {});
    }
  });

  describe("pinning", () => {
    beforeEach(() => {
      queue.upsert({ id: "A", category: "permission", workspaceId: "W1", workspaceTitle: "Alpha", workspaceDir: `${HOME}/workspace/a`, body: "approve?" });
      queue.upsert({ id: "B", category: "running", workspaceId: "W2", workspaceTitle: "Bravo", workspaceDir: `${HOME}/workspace/b`, body: "" });
    });

    it("moves a pinned item out of items(), grouped() and the pending stats", () => {
      queue.pin("A");
      assert.deepEqual(queue.items().map((i) => i.id), ["B"]);
      assert.deepEqual(queue.pinnedItems().map((i) => i.id), ["A"]);
      assert.deepEqual(queue.grouped().groups.flatMap((g) => g.items.map((i) => i.id)), ["B"]);
      const stats = queue.stats();
      assert.equal(stats.total, 1);
      assert.equal(stats.pending, 0);
      assert.equal(stats.pinned, 1);
    });

    it("unpin returns the item to items()", () => {
      queue.pin("A");
      queue.unpin("A");
      assert.deepEqual(queue.pinnedItems(), []);
      assert.equal(queue.items().length, 2);
    });

    it("pinning a dismissed item takes it out of the dismissed list", () => {
      queue.dismiss("A");
      queue.pin("A");
      assert.deepEqual(queue.dismissedItems(), []);
      assert.deepEqual(queue.pinnedItems().map((i) => i.id), ["A"]);
    });

    it("dismissing a pinned item unpins it", () => {
      queue.pin("A");
      queue.dismiss("A");
      assert.deepEqual(queue.pinnedItems(), []);
      assert.deepEqual(queue.dismissedItems().map((i) => i.id), ["A"]);
    });

    it("keeps the pinned flag when the item is upserted again", () => {
      queue.pin("A");
      queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceTitle: "Alpha", body: "done" });
      assert.deepEqual(queue.pinnedItems().map((i) => i.category), ["idle"]);
    });

    it("keeps the awaiting flag across upserts and clears it on unpin or dismiss", () => {
      queue.pin("A");
      queue.setAwaiting("A", true);
      queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceTitle: "Alpha", body: "done" });
      assert.equal(queue.get("A").awaiting, true);
      queue.unpin("A");
      assert.equal(queue.get("A").awaiting, false);

      queue.pin("A");
      queue.setAwaiting("A", true);
      queue.dismiss("A");
      assert.equal(queue.get("A").awaiting, false);
    });

    it("clearAwaitingForWorkspace reports whether anything was cleared", () => {
      queue.pin("A");
      queue.setAwaiting("A", true);
      assert.equal(queue.clearAwaitingForWorkspace("W1"), true);
      assert.equal(queue.get("A").awaiting, false);
      assert.equal(queue.clearAwaitingForWorkspace("W1"), false);
    });

    it("sorts pinned items by title", () => {
      queue.pin("B");
      queue.pin("A");
      assert.deepEqual(queue.pinnedItems().map((i) => i.workspaceTitle), ["Alpha", "Bravo"]);
    });

    it("persists pinned items across save/load", async () => {
      const tmpFile = join(tmpdir(), `queue-pin-test-${Date.now()}.json`);
      try {
        queue.pin("A");
        await queue.save(tmpFile);
        const loaded = new Queue();
        await loaded.load(tmpFile);
        assert.deepEqual(loaded.pinnedItems().map((i) => i.id), ["A"]);
        assert.deepEqual(loaded.items().map((i) => i.id), ["B"]);
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    });
  });

  describe("pinned repos", () => {
    const REPO = "/home/user/my-project";
    const OTHER = "/home/user/other";

    beforeEach(() => {
      queue.upsert({ id: "A", category: "permission", workspaceId: "W1", workspaceTitle: "Alpha", repoRoot: REPO, workspaceDir: REPO, body: "approve?" });
      queue.upsert({ id: "B", category: "running", workspaceId: "W2", workspaceTitle: "Bravo", repoRoot: REPO, workspaceDir: `${REPO}/.claude/worktrees/feature`, body: "" });
      queue.upsert({ id: "C", category: "idle", workspaceId: "W3", workspaceTitle: "Charlie", repoRoot: OTHER, workspaceDir: OTHER, body: "done" });
      queue.upsert({ id: "H", category: "terminal", workspaceId: "WH", workspaceTitle: "Dashboard Host", repoRoot: REPO, workspaceDir: REPO, isHost: true, body: "" });
    });

    it("collapses the repo's workspaces into one group, leaving the host out", () => {
      queue.pinRepo(REPO);
      assert.deepEqual(queue.items().map((i) => i.id), ["C", "H"]);
      const groups = queue.pinnedRepoGroups();
      assert.equal(groups.length, 1);
      assert.equal(groups[0].repoRoot, REPO);
      assert.equal(groups[0].title, "my-project");
      assert.deepEqual(groups[0].items.map((i) => i.id), ["A", "B"]);
      assert.equal(groups[0].attention, 1);
    });

    it("counts members awaiting you on the group and clears them when the repo is unpinned", () => {
      queue.pinRepo(REPO);
      queue.setAwaiting("A", true);
      assert.equal(queue.pinnedRepoGroups()[0].awaiting, 1);
      queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceTitle: "Alpha", repoRoot: REPO, workspaceDir: REPO, workspaceSelected: true, body: "" });
      assert.equal(queue.pinnedRepoGroups()[0].awaiting, 0, "a selected member is not awaiting");
      queue.upsert({ id: "A", category: "idle", workspaceId: "W1", workspaceTitle: "Alpha", repoRoot: REPO, workspaceDir: REPO, workspaceSelected: false, body: "" });
      queue.unpinRepo(REPO);
      assert.equal(queue.get("A").awaiting, false);
    });

    it("absorbs individual pins in that repo", () => {
      queue.pin("A");
      queue.pinRepo(REPO);
      assert.equal(queue.get("A").pinned, false);
      assert.deepEqual(queue.pinnedItems(), []);
    });

    it("ignores an individual pin on a group member", () => {
      queue.pinRepo(REPO);
      queue.pin("A");
      assert.deepEqual(queue.pinnedItems(), []);
      assert.deepEqual(queue.pinnedRepoGroups()[0].items.map((i) => i.id), ["A", "B"]);
    });

    it("keeps a dismissed member in Dismissed, out of the group", () => {
      queue.dismiss("B");
      queue.pinRepo(REPO);
      assert.deepEqual(queue.dismissedItems().map((i) => i.id), ["B"]);
      assert.deepEqual(queue.pinnedRepoGroups()[0].items.map((i) => i.id), ["A"]);
    });

    it("adds a new workspace in the repo to the group", () => {
      queue.pinRepo(REPO);
      queue.upsert({ id: "D", category: "idle", workspaceId: "W4", workspaceTitle: "Delta", repoRoot: REPO, workspaceDir: REPO, body: "" });
      assert.deepEqual(queue.pinnedRepoGroups()[0].items.map((i) => i.id), ["A", "B", "D"]);
      assert.ok(!queue.items().some((i) => i.id === "D"));
    });

    it("leaves sessionCount unchanged when the repo is pinned", () => {
      queue.pin("C");
      const before = queue.sessionCount();
      assert.equal(before, 3);
      queue.pinRepo(REPO);
      assert.equal(queue.sessionCount(), before);
    });

    it("leaves dismissed workspaces and the host out of sessionCount", () => {
      queue.pinRepo(REPO);
      queue.dismiss("B");
      assert.equal(queue.sessionCount(), 2);
    });

    it("unpinRepo returns members to items(), unpinned", () => {
      queue.pin("A");
      queue.pinRepo(REPO);
      queue.unpinRepo(REPO);
      assert.deepEqual(queue.pinnedRepoGroups(), []);
      assert.deepEqual(queue.pinnedItems(), []);
      assert.deepEqual(queue.items().map((i) => i.id).sort(), ["A", "B", "C", "H"]);
    });

    it("keeps an empty group with no items or attention, and fills it when the repo gets a workspace", () => {
      queue.pinRepo(REPO);
      queue.remove("A");
      queue.remove("B");
      assert.deepEqual(
        queue.pinnedRepoGroups().map((g) => ({ repoRoot: g.repoRoot, title: g.title, attention: g.attention, items: g.items })),
        [{ repoRoot: REPO, title: "my-project", attention: 0, items: [] }]
      );
      queue.upsert({ id: "E", category: "running", workspaceId: "W5", workspaceTitle: "Echo", repoRoot: REPO, workspaceDir: REPO, body: "" });
      assert.deepEqual(queue.pinnedRepoGroups().map((g) => g.items.map((i) => i.id)), [["E"]]);
    });

    it("ignores invalid repo roots", () => {
      queue.pinRepo(null);
      queue.pinRepo("");
      queue.pinRepo(42);
      assert.deepEqual(queue.pinnedRepoGroups(), []);
      assert.equal(queue.items().length, 4);
    });

    it("counts members as pinned and leaves them out of total and pending", () => {
      queue.pin("C");
      queue.pinRepo(REPO);
      const stats = queue.stats();
      assert.equal(stats.pinned, 3);
      assert.equal(stats.total, 1);
      assert.equal(stats.pending, 0);
    });

    it("sorts groups by title", () => {
      queue.pinRepo(REPO);
      queue.pinRepo(OTHER);
      assert.deepEqual(queue.pinnedRepoGroups().map((g) => g.title), ["my-project", "other"]);
    });

    it("persists pinned repos across save/load", async () => {
      const tmpFile = join(tmpdir(), `queue-pin-repo-test-${Date.now()}.json`);
      try {
        queue.pinRepo(REPO);
        await queue.save(tmpFile);
        const loaded = new Queue();
        await loaded.load(tmpFile);
        assert.deepEqual(loaded.pinnedRepoGroups().map((g) => g.repoRoot), [REPO]);
        assert.deepEqual(loaded.items().map((i) => i.id), ["C", "H"]);
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    });

    it("loads a saved file that has no pinnedRepos", async () => {
      const tmpFile = join(tmpdir(), `queue-pin-repo-legacy-${Date.now()}.json`);
      try {
        await writeFile(tmpFile, JSON.stringify({ items: { C: queue.get("C") }, recentDirs: {} }));
        const loaded = new Queue();
        await loaded.load(tmpFile);
        assert.deepEqual(loaded.pinnedRepoGroups(), []);
        assert.deepEqual(loaded.items().map((i) => i.id), ["C"]);
      } finally {
        await unlink(tmpFile).catch(() => {});
      }
    });
  });
});
