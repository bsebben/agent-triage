import { describe, it, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { categoryForAgent, enrichNotification, latestNotificationPerWorkspace, Monitor } from "../src/monitor.js";
import { Queue } from "../src/queue.js";

// A bare set of workspace ids is an agent whose live state cmux doesn't report.
const toAgentStates = (agents) =>
  agents instanceof Map ? agents : new Map([...agents].map((id) => [id, { state: null }]));

describe("latestNotificationPerWorkspace", () => {
  const completion = { id: "N1", workspaceId: "W1", category: "completion", body: "Here is the reply", createdAt: 1000 };
  const waiting = { id: "N2", workspaceId: "W1", category: "waiting", body: "Claude is waiting for your input", createdAt: 2000 };

  it("passes a lone notification through unchanged", () => {
    assert.deepEqual(latestNotificationPerWorkspace([completion]), [completion]);
  });

  it("keeps the newest notification for a workspace", () => {
    const permission = { id: "N3", workspaceId: "W1", category: "permission", body: "approve?", createdAt: 3000 };
    const result = latestNotificationPerWorkspace([completion, permission, waiting]);
    assert.equal(result.length, 1);
    assert.equal(result[0].id, "N3");
    assert.equal(result[0].body, "approve?");
  });

  it("carries the completion's reply text onto a newer waiting notification", () => {
    const [result] = latestNotificationPerWorkspace([waiting, completion]);
    assert.equal(result.id, "N2");
    assert.equal(result.category, "waiting");
    assert.equal(result.body, "Here is the reply");
  });

  it("keeps the waiting body when there is no completion to borrow from", () => {
    const [result] = latestNotificationPerWorkspace([waiting]);
    assert.equal(result.body, "Claude is waiting for your input");
  });

  it("does not borrow a body when the newest notification is a completion", () => {
    const olderWaiting = { ...waiting, createdAt: 500 };
    const [result] = latestNotificationPerWorkspace([completion, olderWaiting]);
    assert.equal(result.id, "N1");
    assert.equal(result.body, "Here is the reply");
  });

  it("keeps each workspace's own latest notification", () => {
    const other = { id: "N9", workspaceId: "W2", category: "waiting", body: "idle", createdAt: 10 };
    const result = latestNotificationPerWorkspace([waiting, completion, other]);
    assert.deepEqual(result.map((n) => n.id).sort(), ["N2", "N9"]);
  });

  it("falls back to list order (newest first) when timestamps are missing", () => {
    const first = { id: "N1", workspaceId: "W1", category: "permission", body: "a", createdAt: null };
    const second = { id: "N2", workspaceId: "W1", category: "completion", body: "b", createdAt: null };
    const [result] = latestNotificationPerWorkspace([first, second]);
    assert.equal(result.id, "N1");
  });

  it("returns an empty list for no notifications", () => {
    assert.deepEqual(latestNotificationPerWorkspace([]), []);
  });
});

describe("enrichNotification", () => {
  it("adds workspace and terminal info to a notification", async () => {
    const notification = {
      id: "A",
      category: "waiting",
      workspaceId: "W1",
      surfaceId: "S1",
    };
    const workspaces = [{ id: "W1", title: "my-project", directory: "/home/testuser/workspace/my-project" }];
    const terminals = [{ workspaceId: "W1", paneId: "P1", directory: "/home/testuser/workspace/my-project", gitBranch: "main" }];

    const result = await enrichNotification(notification, workspaces, terminals);
    assert.equal(result.workspaceTitle, "my-project");
    assert.equal(result.workspaceDir, "/home/testuser/workspace/my-project");
    assert.equal(result.gitBranch, "main");
    assert.equal(result.isWorktree, false);
  });

  it("attaches worktree info resolved from the workspace directory", async () => {
    const notification = { id: "A", category: "waiting", workspaceId: "W1", surfaceId: "S1" };
    const workspaces = [{ id: "W1", title: "my-project", directory: "/home/user/my-project-worktrees/wt-demo" }];
    const terminals = [{ workspaceId: "W1", paneId: "P1", directory: "/home/user/my-project-worktrees/wt-demo", gitBranch: "demo" }];
    const resolveWorktreeFn = async (dir) => {
      assert.equal(dir, "/home/user/my-project-worktrees/wt-demo");
      return { isWorktree: true, worktreeName: "wt-demo", repoRoot: "/home/user/my-project", repoName: "my-project" };
    };

    const result = await enrichNotification(notification, workspaces, terminals, resolveWorktreeFn);
    assert.equal(result.isWorktree, true);
    assert.equal(result.worktreeName, "wt-demo");
    assert.equal(result.repoRoot, "/home/user/my-project");
  });

  it("flags a notification belonging to the dashboard host workspace", async () => {
    const notification = { id: "A", category: "waiting", workspaceId: "HOST", surfaceId: "S1" };
    const workspaces = [{ id: "HOST", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage" }];

    const result = await enrichNotification(notification, workspaces, []);
    assert.equal(result.isHost, true);
  });

  it("does not flag a regular workspace's notification as the host", async () => {
    const notification = { id: "A", category: "waiting", workspaceId: "W1", surfaceId: "S1" };
    const workspaces = [{ id: "W1", title: "my-project", directory: "/home/user/my-project" }];

    const result = await enrichNotification(notification, workspaces, []);
    assert.equal(result.isHost, false);
  });
});

describe("Monitor terminal detection", () => {
  let queue;

  function makeCmux({ notifications = [], workspaces = [], terminals = [], agentWorkspaceIds = new Set(), bypassWorkspaceIds = new Set(), reorderWorkspaces = async () => {} }) {
    return {
      listNotifications: async () => notifications,
      listWorkspaces: async () => workspaces,
      listTerminals: async () => terminals,
      listAgentStates: async () => toAgentStates(agentWorkspaceIds),
      listBypassWorkspaceIds: async () => bypassWorkspaceIds,
      readScreen: async () => null,
      reorderWorkspaces,
    };
  }

  beforeEach(() => {
    queue = new Queue();
  });

  it("attaches worktree info to a synthetic (notification-less) item", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "my-project", directory: "/home/user/my-project-worktrees/wt-demo" }],
      terminals: [{ workspaceId: "W1", paneId: "P1", directory: "/home/user/my-project-worktrees/wt-demo", gitBranch: "demo" }],
      agentWorkspaceIds: new Set(["W1"]),
    });
    const resolveWorktreeFn = async () => ({
      isWorktree: true,
      worktreeName: "wt-demo",
      repoRoot: "/home/user/my-project",
      repoName: "my-project",
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].isWorktree, true);
    assert.equal(items[0].worktreeName, "wt-demo");
    assert.equal(items[0].repoRoot, "/home/user/my-project");
  });

  it("marks workspace without notification history as terminal", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "my-terminal", directory: "/home/user" }],
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();
    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].category, "terminal");
    assert.equal(items[0].workspaceId, "W1");
  });

  it("exposes the dashboard host's workspace id for callers that need to guard against it", async () => {
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "HOST", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage" },
        { id: "W1", title: "my-project", directory: "/home/user/my-project" },
      ],
    });
    const monitor = new Monitor(queue, { cmuxApi });
    assert.equal(monitor.hostWorkspaceId, null, "unset before the first poll");

    await monitor.poll();
    assert.equal(monitor.hostWorkspaceId, "HOST");
  });

  it("clears the exposed host workspace id once cmux no longer reports it", async () => {
    const state = { workspaces: [{ id: "HOST", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage" }] };
    const cmuxApi = makeCmux({ workspaces: state.workspaces });
    cmuxApi.listWorkspaces = async () => state.workspaces;
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    assert.equal(monitor.hostWorkspaceId, "HOST");

    state.workspaces = [];
    await monitor.poll();
    assert.equal(monitor.hostWorkspaceId, null);
  });

  it("gives the dashboard host workspace a real, flagged card", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "HOST", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage" }],
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].workspaceId, "HOST");
    assert.equal(items[0].category, "terminal");
    assert.equal(items[0].isHost, true);
  });

  it("does not flag a regular workspace's card as the host", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "my-terminal", directory: "/home/user" }],
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    assert.equal(queue.items()[0].isHost, false);
  });

  it("marks workspace with claude_code tag as running", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      terminals: [{ workspaceId: "W1", paneId: "P1", directory: "/home/user/project", gitBranch: "main" }],
      agentWorkspaceIds: new Set(["W1"]),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].category, "running");
  });

  it("marks workspace with agent title prefix as running", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "✳ my-project", directory: "/home/user/project" }],
      terminals: [{ workspaceId: "W1", paneId: "P1", directory: "/home/user/project", gitBranch: "main" }],
      agentWorkspaceIds: new Set(["W1"]),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].category, "running");
  });

  it("marks workspace with idle braille prefix as running", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "⠂ my-project", directory: "/home/user/project" }],
      terminals: [{ workspaceId: "W1", paneId: "P1", directory: "/home/user/project", gitBranch: "main" }],
      agentWorkspaceIds: new Set(["W1"]),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].category, "running");
  });

  describe("agent grace period", () => {
    const workspaces = [{ id: "W1", title: "claude-session", directory: "/home/user/project" }];

    function setup() {
      const agentIds = new Set(["W1"]);
      const clock = { t: 1_000_000 };
      const monitor = new Monitor(queue, {
        cmuxApi: makeCmux({ workspaces, agentWorkspaceIds: agentIds }),
        agentGraceMs: 15000,
        nowFn: () => clock.t,
      });
      return { agentIds, clock, monitor };
    }

    it("stays an agent through a brief gap in the claude_code tag", async () => {
      const { agentIds, clock, monitor } = setup();
      await monitor.poll();
      assert.equal(queue.items()[0].category, "running");

      agentIds.clear();
      clock.t += 6000;
      await monitor.poll();
      assert.equal(queue.items()[0].category, "running");
    });

    it("reverts to terminal once the tag has been gone longer than the grace period", async () => {
      const { agentIds, clock, monitor } = setup();
      await monitor.poll();

      agentIds.clear();
      clock.t += 16000;
      await monitor.poll();
      assert.equal(queue.items()[0].category, "terminal");
    });

    it("measures the grace from the last time the tag was seen, not from the first miss", async () => {
      const { agentIds, clock, monitor } = setup();
      await monitor.poll();

      agentIds.clear();
      clock.t += 10000;
      await monitor.poll();
      assert.equal(queue.items()[0].category, "running");

      clock.t += 6000;
      await monitor.poll();
      assert.equal(queue.items()[0].category, "terminal");
    });

    it("renews the grace each time the tag comes back", async () => {
      const { agentIds, clock, monitor } = setup();
      await monitor.poll();

      agentIds.clear();
      clock.t += 10000;
      await monitor.poll();

      agentIds.add("W1");
      clock.t += 1000;
      await monitor.poll();

      agentIds.clear();
      clock.t += 14000;
      await monitor.poll();
      assert.equal(queue.items()[0].category, "running");
    });

    it("never treats a workspace as an agent that was not seen as one", async () => {
      const { agentIds, monitor } = setup();
      agentIds.clear();
      await monitor.poll();
      assert.equal(queue.items()[0].category, "terminal");
    });
  });

  it("distinguishes terminal and agent workspaces in same poll", async () => {
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W1", title: "agent", directory: "/home/user/project" },
        { id: "W2", title: "plain-shell", directory: "/home/user" },
      ],
      agentWorkspaceIds: new Set(["W1"]),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 2);
    const w1 = items.find((i) => i.workspaceId === "W1");
    const w2 = items.find((i) => i.workspaceId === "W2");
    assert.equal(w1.category, "running");
    assert.equal(w2.category, "terminal");
  });

  it("preserves dismiss when notification ID rotates for the same workspace", async () => {
    const state = {
      notifications: [
        { id: "notif-1", category: "permission", workspaceId: "W1", surfaceId: "S1", body: "approve?" },
      ],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1"])),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    assert.equal(queue.items().length, 1);
    queue.dismiss("notif-1");
    assert.equal(queue.dismissedItems().length, 1);

    state.notifications = [
      { id: "notif-2", category: "permission", workspaceId: "W1", surfaceId: "S1", body: "approve?" },
    ];
    await monitor.poll();

    assert.equal(queue.items().length, 0, "rotated notification should inherit dismiss");
    assert.equal(queue.dismissedItems().length, 1, "should have one dismissed entry");
    assert.equal(queue.dismissedItems()[0].id, "notif-2", "dismissed entry should use the new ID");
  });

  it("preserves dismiss when synthetic ID is stable across polls", async () => {
    const state = {
      notifications: [],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(state.agentWorkspaceIds),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    assert.equal(queue.items().length, 1);
    assert.equal(queue.items()[0].id, "synthetic-W1");
    queue.dismiss("synthetic-W1");
    assert.equal(queue.dismissedItems().length, 1);

    await monitor.poll();
    assert.equal(queue.items().length, 0, "dismissed synthetic should stay dismissed");
    assert.equal(queue.dismissedItems().length, 1);
  });

  it("reaps a dismissed item when its workspace no longer exists in cmux", async () => {
    const state = {
      notifications: [],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(state.agentWorkspaceIds),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    queue.dismiss("synthetic-W1");
    assert.equal(queue.dismissedItems().length, 1);

    state.workspaces = [];
    state.agentWorkspaceIds = new Set();
    await monitor.poll();

    assert.equal(queue.dismissedItems().length, 0, "dismissed item for a closed workspace should be reaped");
    assert.equal(queue.items().length, 0);
  });

  it("keeps a workspace pinned when notification ID rotates, even if it now needs attention", async () => {
    const state = {
      notifications: [
        { id: "notif-1", category: "idle", workspaceId: "W1", surfaceId: "S1", body: "done" },
      ],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1"])),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    queue.pin("notif-1");

    state.notifications = [
      { id: "notif-2", category: "permission", workspaceId: "W1", surfaceId: "S1", body: "approve?" },
    ];
    await monitor.poll();

    assert.equal(queue.items().length, 0, "pinned workspace should not resurface as an active card");
    assert.deepEqual(queue.pinnedItems().map((i) => i.id), ["notif-2"]);
  });

  describe("pinned awaiting flag", () => {
    const setup = () => {
      const state = { agentState: "running", selected: false, id: 1 };
      const cmuxApi = {
        listNotifications: async () => [
          { id: `notif-${state.id}`, category: "completion", workspaceId: "W1", surfaceId: "S1", body: "done" },
        ],
        listWorkspaces: async () => [
          { id: "W1", title: "claude-session", directory: "/home/user/project", selected: state.selected },
        ],
        listTerminals: async () => [],
        listAgentStates: async () => new Map([["W1", { state: state.agentState }]]),
        listBypassWorkspaceIds: async () => new Set(),
        readScreen: async () => null,
      };
      const monitor = new Monitor(queue, { cmuxApi });
      const awaiting = () => queue.pinnedItems()[0].awaiting;
      return { state, monitor, awaiting };
    };

    it("sets when a pinned agent stops while unselected, and clears on select", async () => {
      const { state, monitor, awaiting } = setup();
      await monitor.poll();
      queue.pin("notif-1");
      await monitor.poll();
      assert.equal(awaiting(), false, "still running");

      state.agentState = "idle";
      await monitor.poll();
      assert.equal(awaiting(), true);

      await monitor.poll();
      assert.equal(awaiting(), true, "stays set while the user hasn't looked");

      state.selected = true;
      await monitor.poll();
      assert.equal(awaiting(), false);
    });

    it("sets again for a later episode after the user left before the reply", async () => {
      const { state, monitor, awaiting } = setup();
      state.agentState = "idle";
      state.selected = true;
      await monitor.poll();
      queue.pin("notif-1");

      state.agentState = "running";
      await monitor.poll();
      state.selected = false;
      await monitor.poll();
      assert.equal(awaiting(), false);

      state.agentState = "permission";
      await monitor.poll();
      assert.equal(awaiting(), true);
    });

    it("does not set when the agent stops while the workspace is selected", async () => {
      const { state, monitor, awaiting } = setup();
      state.selected = true;
      await monitor.poll();
      queue.pin("notif-1");
      state.agentState = "idle";
      await monitor.poll();
      assert.equal(awaiting(), false);
    });

    it("does not set for a workspace that was already waiting when pinned", async () => {
      const { state, monitor, awaiting } = setup();
      state.agentState = "idle";
      await monitor.poll();
      queue.pin("notif-1");
      await monitor.poll();
      assert.equal(awaiting(), false);
    });

    it("carries the flag across a notification id rotation", async () => {
      const { state, monitor, awaiting } = setup();
      await monitor.poll();
      queue.pin("notif-1");
      state.agentState = "idle";
      await monitor.poll();
      assert.equal(awaiting(), true);

      state.id = 2;
      await monitor.poll();
      assert.deepEqual(queue.pinnedItems().map((i) => i.id), ["notif-2"]);
      assert.equal(awaiting(), true);
    });
  });

  it("reaps a pinned item when its workspace no longer exists in cmux", async () => {
    const state = {
      notifications: [],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(state.agentWorkspaceIds),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    queue.pin("synthetic-W1");
    assert.equal(queue.pinnedItems().length, 1);

    state.workspaces = [];
    state.agentWorkspaceIds = new Set();
    await monitor.poll();

    assert.equal(queue.pinnedItems().length, 0, "pinned item for a closed workspace should be reaped");
  });

  it("removes a pinned-repo group member when its workspace no longer exists in cmux", async () => {
    const state = {
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/my-project" }],
      agentWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(state.agentWorkspaceIds),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const resolveWorktreeFn = async () => ({ isWorktree: false, repoRoot: "/home/user/my-project", repoName: "my-project" });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn });

    await monitor.poll();
    queue.pinRepo("/home/user/my-project");
    assert.equal(queue.groupMemberItems().length, 1);

    state.workspaces = [];
    state.agentWorkspaceIds = new Set();
    await monitor.poll();

    assert.deepEqual(queue.groupMemberItems(), []);
    assert.deepEqual(queue.pinnedRepoGroups().map((g) => g.items.length), [0]);
  });

  describe("pinned repo group awaiting flag", () => {
    const REPO = "/home/user/my-project";
    const setup = () => {
      const state = { agentState: "running", selected: false, id: 1 };
      const cmuxApi = {
        listNotifications: async () => [
          { id: `notif-${state.id}`, category: "completion", workspaceId: "W1", surfaceId: "S1", body: "done" },
        ],
        listWorkspaces: async () => [
          { id: "W1", title: "claude-session", directory: REPO, selected: state.selected },
        ],
        listTerminals: async () => [],
        listAgentStates: async () => new Map([["W1", { state: state.agentState }]]),
        listBypassWorkspaceIds: async () => new Set(),
        readScreen: async () => null,
      };
      const resolveWorktreeFn = async () => ({ isWorktree: false, repoRoot: REPO, repoName: "my-project" });
      const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn });
      const awaiting = () => queue.pinnedRepoGroups()[0].awaiting;
      return { state, monitor, awaiting };
    };

    it("sets for a member that stops while unselected, and clears on select", async () => {
      const { state, monitor, awaiting } = setup();
      await monitor.poll();
      queue.pinRepo(REPO);
      await monitor.poll();
      assert.equal(awaiting(), 0);

      state.agentState = "idle";
      await monitor.poll();
      assert.equal(awaiting(), 1);

      state.selected = true;
      await monitor.poll();
      assert.equal(awaiting(), 0);
    });

    it("carries the flag across a member's notification id rotation", async () => {
      const { state, monitor, awaiting } = setup();
      await monitor.poll();
      queue.pinRepo(REPO);
      state.agentState = "idle";
      await monitor.poll();
      assert.equal(awaiting(), 1);

      state.id = 2;
      await monitor.poll();
      assert.deepEqual(queue.pinnedRepoGroups()[0].items.map((i) => i.id), ["notif-2"]);
      assert.equal(awaiting(), 1);
    });
  });

  it("keeps one group member when its notification ID rotates", async () => {
    const state = {
      notifications: [{ id: "notif-1", category: "idle", workspaceId: "W1", surfaceId: "S1", body: "done" }],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/my-project" }],
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1"])),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const resolveWorktreeFn = async () => ({ isWorktree: false, repoRoot: "/home/user/my-project", repoName: "my-project" });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn });

    await monitor.poll();
    queue.pinRepo("/home/user/my-project");

    state.notifications = [{ id: "notif-2", category: "permission", workspaceId: "W1", surfaceId: "S1", body: "approve?" }];
    await monitor.poll();

    assert.equal(queue.items().length, 0);
    assert.deepEqual(queue.groupMemberItems().map((i) => i.id), ["notif-2"]);
  });

  it("sets bypassPermissions on synthetic running items", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
      bypassWorkspaceIds: new Set(["W1"]),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].bypassPermissions, true);
  });

  it("sets bypassPermissions false when workspace is not in bypass mode", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
      bypassWorkspaceIds: new Set(),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].bypassPermissions, false);
  });

  it("sets bypassPermissions on enriched notification items", async () => {
    const cmuxApi = makeCmux({
      notifications: [
        { id: "notif-1", category: "permission", workspaceId: "W1", surfaceId: "S1", body: "approve?" },
      ],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      bypassWorkspaceIds: new Set(["W1"]),
    });
    const monitor = new Monitor(queue, { cmuxApi });
    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].bypassPermissions, true);
  });

  it("updates bypassPermissions when session mode changes between polls", async () => {
    const state = {
      bypassWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1"])),
      listBypassWorkspaceIds: async () => state.bypassWorkspaceIds,
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    assert.equal(queue.items()[0].bypassPermissions, true);

    state.bypassWorkspaceIds = new Set();
    await monitor.poll();
    assert.equal(queue.items()[0].bypassPermissions, false);
  });

  it("triggers an out-of-cycle poll when a workspace event fires", async () => {
    const state = {
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(state.agentWorkspaceIds),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    let onEvent;
    const subscribeWorkspaceEventsFn = (cb) => {
      onEvent = cb;
      return () => {};
    };
    const monitor = new Monitor(queue, {
      cmuxApi,
      resolveWorktreeFn: async () => ({ isWorktree: false }),
      subscribeWorkspaceEventsFn,
      pollIntervalMs: 60_000,
      immediatePollDebounceMs: 0,
    });

    monitor.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(queue.items().length, 1, "initial start() poll should have populated the queue");

    state.workspaces = [
      { id: "W1", title: "claude-session", directory: "/home/user/project" },
      { id: "W2", title: "another-session", directory: "/home/user/other" },
    ];
    state.agentWorkspaceIds = new Set(["W1", "W2"]);
    onEvent({ type: "event", name: "workspace.selected", category: "workspace" });
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.equal(queue.items().length, 2, "event should have triggered an immediate poll picking up W2");
    monitor.stop();
  });

  it("debounces a burst of workspace events into a single poll", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
    });
    let pollCount = 0;
    const originalListWorkspaces = cmuxApi.listWorkspaces;
    cmuxApi.listWorkspaces = async () => {
      pollCount++;
      return originalListWorkspaces();
    };
    let onEvent;
    const subscribeWorkspaceEventsFn = (cb) => {
      onEvent = cb;
      return () => {};
    };
    const monitor = new Monitor(queue, {
      cmuxApi,
      resolveWorktreeFn: async () => ({ isWorktree: false }),
      subscribeWorkspaceEventsFn,
      pollIntervalMs: 60_000,
      immediatePollDebounceMs: 20,
    });

    monitor.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const pollsBeforeBurst = pollCount;

    onEvent({ type: "event", name: "workspace.selected" });
    onEvent({ type: "event", name: "workspace.selected" });
    onEvent({ type: "event", name: "workspace.selected" });
    await new Promise((resolve) => setTimeout(resolve, 80));

    assert.equal(pollCount - pollsBeforeBurst, 1, "a burst of events should coalesce into one poll");
    monitor.stop();
  });

  it("evicts a dismissed synthetic entry when the workspace starts producing notifications", async () => {
    const state = {
      notifications: [],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
      agentWorkspaceIds: new Set(["W1"]),
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(state.agentWorkspaceIds),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();
    assert.equal(queue.items().length, 1);
    queue.dismiss("synthetic-W1");
    assert.equal(queue.dismissedItems().length, 1);

    state.notifications = [
      { id: "notif-abc", category: "permission", workspaceId: "W1", surfaceId: "S1", body: "approve?" },
    ];
    await monitor.poll();

    assert.equal(queue.items().length, 1, "notification should be the only active entry");
    assert.equal(queue.items()[0].id, "notif-abc");
    assert.equal(queue.dismissedItems().length, 0, "stale dismissed synthetic should be evicted");
  });

  it("shows one card per workspace when cmux holds a completion and a newer waiting notification", async () => {
    const state = {
      notifications: [
        { id: "notif-waiting", category: "waiting", workspaceId: "W1", surfaceId: "S1", body: "waiting", createdAt: 2000 },
        { id: "notif-done", category: "completion", workspaceId: "W1", surfaceId: "S1", body: "the reply", createdAt: 1000 },
      ],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1"])),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].id, "notif-waiting");
    assert.equal(items[0].body, "the reply");
  });

  it("excludes and reaps notifications for workspaces outside the hosting window", async () => {
    // notification.list is global, but workspace.list only reflects the
    // window Agent Triage is hosted in — a notification for a workspace in
    // some other window (e.g. a stray second cmux window) should never
    // surface as a permanent, unresolved "Unknown" card.
    const state = {
      notifications: [
        { id: "notif-own", category: "waiting", workspaceId: "W1", surfaceId: "S1", body: "waiting" },
        { id: "notif-foreign", category: "permission", workspaceId: "GHOST-1", surfaceId: "S2", body: "approve?" },
      ],
      workspaces: [{ id: "W1", title: "claude-session", directory: "/home/user/project" }],
    };
    const cmuxApi = {
      listNotifications: async () => state.notifications,
      listWorkspaces: async () => state.workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1"])),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    await monitor.poll();

    const items = queue.items();
    assert.equal(items.length, 1, "only the notification for a known workspace should surface");
    assert.equal(items[0].workspaceId, "W1");

    // Even if cmux keeps re-reporting the foreign notification on every
    // poll (as it did live — the ghost window doesn't go away on its own),
    // it should never accumulate as a permanent item.
    await monitor.poll();
    assert.equal(queue.items().length, 1);
  });
});

describe("Monitor tab order sync", () => {
  let queue;

  // Mirrors `cmux reorder-workspaces`: the pinned group always precedes the
  // unpinned group, and --order only sets the leading order *within* each
  // group ("unmentioned workspaces keep their relative order after listed
  // peers in the same group"). Applying it for real is what lets these tests
  // check that a reorder converges instead of being re-pushed every poll.
  function applyReorder(state, windowId, order) {
    const indices = [];
    state.forEach((w, i) => {
      if (w.windowId === windowId) indices.push(i);
    });
    const group = (pinned) => {
      const members = indices.map((i) => state[i]).filter((w) => !!w.pinned === pinned);
      const listed = order.map((id) => members.find((w) => w.id === id)).filter(Boolean);
      const rest = members.filter((w) => !listed.includes(w));
      return [...listed, ...rest];
    };
    const reordered = [...group(true), ...group(false)];
    indices.forEach((idx, n) => {
      state[idx] = reordered[n];
    });
  }

  function makeCmux({ notifications = [], workspaces = [], terminals = [], agentWorkspaceIds = new Set(), bypassWorkspaceIds = new Set(), reorderWorkspaces = async () => {} }) {
    const state = [...workspaces];
    return {
      listNotifications: async () => notifications,
      listWorkspaces: async () => state.map((w) => ({ ...w })),
      listTerminals: async () => terminals,
      listAgentStates: async () => toAgentStates(agentWorkspaceIds),
      listBypassWorkspaceIds: async () => bypassWorkspaceIds,
      readScreen: async () => null,
      reorderWorkspaces: async (windowId, order) => {
        await reorderWorkspaces(windowId, order);
        applyReorder(state, windowId, order);
      },
      currentOrder: (windowId) => state.filter((w) => w.windowId === windowId).map((w) => w.id),
    };
  }

  beforeEach(() => {
    queue = new Queue();
  });

  it("pushes Agent Triage's order to cmux when it differs from cmux's current order", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    // Directory groups sort alphabetically ("a" before "b"), so Agent
    // Triage's own order puts W2 first even though cmux currently has W1 first.
    assert.equal(calls.length, 1);
    assert.equal(calls[0].windowId, "WIN1");
    assert.deepEqual(calls[0].order, ["W2", "W1"]);
  });

  it("does not call reorder when cmux's order already matches", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    assert.equal(calls.length, 0);
  });

  it("does not reorder a window with only one known workspace", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", windowId: "WIN1", title: "solo", directory: "/home/user/solo" }],
      agentWorkspaceIds: new Set(["W1"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    assert.equal(calls.length, 0);
  });

  it("keeps each window's reorder independent", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
        { id: "W3", windowId: "WIN2", title: "y-project", directory: "/home/user/y" },
        { id: "W4", windowId: "WIN2", title: "x-project", directory: "/home/user/x" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2", "W3", "W4"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    assert.equal(calls.length, 2);
    const byWindow = Object.fromEntries(calls.map((c) => [c.windowId, c.order]));
    assert.deepEqual(byWindow.WIN1, ["W2", "W1"]);
    assert.deepEqual(byWindow.WIN2, ["W4", "W3"]);
  });

  it("places dismissed workspaces after active ones in the pushed order", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W1", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
        { id: "W2", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();
    assert.equal(calls.length, 0, "already in order, nothing to push yet");

    queue.dismiss("synthetic-W1");
    calls.length = 0;
    await monitor.poll();

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].order, ["W2", "W1"]);
  });

  it("moves an unpinned dashboard host workspace to the end of the tab order", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "HOST", windowId: "WIN1", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage" },
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].order, ["W2", "W1", "HOST"]);
    assert.deepEqual(cmuxApi.currentOrder("WIN1"), ["W2", "W1", "HOST"]);

    // Converged: repeated polls must not re-push the same order.
    await monitor.poll();
    await monitor.poll();
    assert.equal(calls.length, 1);
  });

  it("converges without churn when the user has pinned the dashboard host tab", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        // cmux keeps pinned tabs ahead of unpinned ones, and reorder-workspaces
        // can only order within a pin group — so a pinned host cannot be moved
        // behind the agent workspaces. What matters is that the sync recognises
        // this and stops, rather than re-pushing an unreachable order forever.
        { id: "HOST", windowId: "WIN1", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage", pinned: true },
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();
    await monitor.poll();
    await monitor.poll();
    await monitor.poll();
    await monitor.poll();

    // One push to sort the unpinned group (W1 before W2 → W2 before W1), then
    // silence. The pinned host stays first; that is cmux's constraint.
    assert.equal(calls.length, 1, "must not re-push an order cmux cannot apply");
    assert.deepEqual(cmuxApi.currentOrder("WIN1"), ["HOST", "W2", "W1"]);
  });

  it("puts pinned-repo group members after pinned workspaces and before unpinned groups", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W4", windowId: "WIN1", title: "d-other", directory: "/home/user/other" },
        { id: "W3", windowId: "WIN1", title: "c-member", directory: "/home/user/my-project/wt" },
        { id: "W2", windowId: "WIN1", title: "b-member", directory: "/home/user/my-project" },
        { id: "W1", windowId: "WIN1", title: "a-pinned", directory: "/home/user/pinned" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2", "W3", "W4"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const resolveWorktreeFn = async (dir) =>
      dir.startsWith("/home/user/my-project") ? { isWorktree: false, repoRoot: "/home/user/my-project", repoName: "my-project" } : { isWorktree: false };
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn });

    await monitor.poll();
    queue.pin("synthetic-W1");
    queue.pinRepo("/home/user/my-project");
    calls.length = 0;
    await monitor.poll();

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].order, ["W1", "W2", "W3", "W4"]);
  });

  it("does not re-push when the dashboard host is already last", async () => {
    const calls = [];
    const cmuxApi = makeCmux({
      workspaces: [
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "HOST", windowId: "WIN1", title: "Agent Triage Dashboard Host", directory: "/home/user/agent-triage" },
      ],
      agentWorkspaceIds: new Set(["W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    assert.equal(calls.length, 0);
  });

  it("does not re-push a duplicated host id when a dismissed card shares the host workspace", async () => {
    const calls = [];
    // The host workspace before cmux titled it: #doPoll's title-based
    // exclusion misses it, so it gets carded and can then be dismissed.
    // Dismissed items are only reaped once their workspace disappears, so the
    // card outlives cmux finally naming the workspace — at which point the
    // host id reaches desiredIds both as a dismissed item and as dashboardWsId.
    const host = { id: "HOST", windowId: "WIN1", title: null, directory: "/home/user/agent-triage" };
    const cmuxApi = makeCmux({
      workspaces: [
        host,
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
      ],
      agentWorkspaceIds: new Set(["HOST", "W1", "W2"]),
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
    });
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();
    queue.dismiss("synthetic-HOST");
    host.title = "Agent Triage Dashboard Host";
    calls.length = 0;

    await monitor.poll();
    await monitor.poll();
    await monitor.poll();

    for (const call of calls) {
      assert.equal(new Set(call.order).size, call.order.length, `pushed order has a duplicate id: ${call.order}`);
    }
    assert.ok(calls.length <= 1, `expected convergence, got ${calls.length} reorder calls`);
  });

  it("ignores its own workspace.reordered event instead of scheduling another poll", async () => {
    const cmuxApi = makeCmux({
      workspaces: [{ id: "W1", windowId: "WIN1", title: "solo", directory: "/home/user/solo" }],
      agentWorkspaceIds: new Set(["W1"]),
    });
    let pollCount = 0;
    const originalListWorkspaces = cmuxApi.listWorkspaces;
    cmuxApi.listWorkspaces = async () => {
      pollCount++;
      return originalListWorkspaces();
    };
    let onEvent;
    const subscribeWorkspaceEventsFn = (cb) => {
      onEvent = cb;
      return () => {};
    };
    const monitor = new Monitor(queue, {
      cmuxApi,
      resolveWorktreeFn: async () => ({ isWorktree: false }),
      subscribeWorkspaceEventsFn,
      pollIntervalMs: 60_000,
      immediatePollDebounceMs: 0,
    });

    monitor.start();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const pollsBeforeEvent = pollCount;

    onEvent({ type: "event", name: "workspace.reordered" });
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.equal(pollCount, pollsBeforeEvent, "a reordered event shouldn't trigger an extra poll");
    monitor.stop();
  });

  it("still syncs tab order while more than one cmux window is open", async () => {
    // listWorkspaces() pins itself to our own window explicitly (see
    // cmux.js#resolveOwnWindowId), so `workspaces` here is reliably our own
    // window's data regardless of windowCount — other cmux windows existing
    // or being focused shouldn't affect this dashboard at all.
    const calls = [];
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => [
        { id: "W1", windowId: "WIN1", title: "b-project", directory: "/home/user/b" },
        { id: "W2", windowId: "WIN1", title: "a-project", directory: "/home/user/a" },
      ],
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set(["W1", "W2"])),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
      reorderWorkspaces: async (windowId, order) => calls.push({ windowId, order }),
      getWindowCount: async () => 2,
    };
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();

    assert.equal(calls.length, 1);
    assert.equal(calls[0].windowId, "WIN1");
    assert.deepEqual(calls[0].order, ["W2", "W1"]);
    assert.equal(monitor.windowCount, 2, "windowCount is still tracked for the informational badge");
  });
});

describe("Monitor reentrancy and dependency injection", () => {
  let queue;

  beforeEach(() => {
    queue = new Queue();
  });

  it("defers an overlapping poll instead of running it concurrently", async () => {
    let inFlight = 0;
    let maxConcurrent = 0;
    let listWorkspacesCalls = 0;
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => {
        listWorkspacesCalls++;
        inFlight++;
        maxConcurrent = Math.max(maxConcurrent, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight--;
        return [];
      },
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set()),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi });

    const first = monitor.poll();
    const second = monitor.poll(); // fires while `first` is still in flight
    await Promise.all([first, second]);
    // The deferred poll runs after `first` resolves, asynchronously — give
    // it a tick to complete before asserting the final call count.
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.equal(maxConcurrent, 1, "polls should never run concurrently");
    assert.equal(listWorkspacesCalls, 2, "the overlapping call should still run once, right after the first");
  });

  it("uses subscribeWorkspaceEvents from an injected cmuxApi without a separate override", async () => {
    let subscribed = false;
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => [],
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(new Set()),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
      subscribeWorkspaceEvents: () => {
        subscribed = true;
        return () => {};
      },
    };
    // Deliberately no subscribeWorkspaceEventsFn override — the injected
    // cmuxApi's own subscribeWorkspaceEvents should be used instead of
    // falling through to the real module (which would open a real socket).
    const monitor = new Monitor(queue, { cmuxApi, pollIntervalMs: 60_000 });

    monitor.start();

    assert.equal(subscribed, true);
    monitor.stop();
  });
});

describe("categoryForAgent", () => {
  it("uses the live state when cmux reports one", () => {
    for (const state of ["permission", "running", "idle"]) {
      assert.equal(categoryForAgent(state, { category: "completion" }), state);
    }
  });

  it("maps the newest notification when there is no live state", () => {
    assert.equal(categoryForAgent(null, { category: "permission" }), "permission");
    assert.equal(categoryForAgent(null, { category: "waiting" }), "idle");
    assert.equal(categoryForAgent(null, { category: "completion" }), "idle");
  });

  it("assumes running with neither a live state nor a usable notification", () => {
    assert.equal(categoryForAgent(null, undefined), "running");
    assert.equal(categoryForAgent(null, { category: "unknown" }), "running");
  });
});

describe("Monitor live-state statuses", () => {
  const workspaces = [{ id: "W1", title: "claude-session", directory: "/home/user/project" }];
  const completion = { id: "N-done", category: "completion", workspaceId: "W1", surfaceId: "S1", body: "the reply", createdAt: 1000 };
  const idlePing = { id: "N-idle", category: "waiting", workspaceId: "W1", surfaceId: "S1", body: "Claude is waiting for your input", createdAt: 2000 };

  async function pollOnce({ notifications = [], agents }) {
    const queue = new Queue();
    const cmuxApi = {
      listNotifications: async () => notifications,
      listWorkspaces: async () => workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => toAgentStates(agents),
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    await new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) }).poll();
    return queue;
  }

  it("shows an idle card, not waiting, when the idle ping follows a completion", async () => {
    const queue = await pollOnce({
      notifications: [idlePing, completion],
      agents: new Map([["W1", { state: "idle" }]]),
    });
    const [item] = queue.items();
    assert.equal(item.category, "idle");
    assert.equal(item.body, "the reply");
  });

  it("lets a running agent override a stale notification and drops its old reply", async () => {
    const queue = await pollOnce({
      notifications: [idlePing, completion],
      agents: new Map([["W1", { state: "running" }]]),
    });
    const [item] = queue.items();
    assert.equal(item.category, "running");
    assert.equal(item.body, "");
  });

  it("lets live permission state override a notification that says completed", async () => {
    const queue = await pollOnce({
      notifications: [completion],
      agents: new Map([["W1", { state: "permission" }]]),
    });
    assert.equal(queue.items()[0].category, "permission");
  });

  it("shows a terminal card for a workspace whose agent has exited, whatever its notifications say", async () => {
    const queue = await pollOnce({ notifications: [idlePing, completion], agents: new Map() });
    const items = queue.items();
    assert.equal(items.length, 1);
    assert.equal(items[0].category, "terminal");
    assert.equal(items[0].body, "");
  });

  it("derives the state of a notification-less agent from its live state", async () => {
    const idle = await pollOnce({ agents: new Map([["W1", { state: "idle" }]]) });
    assert.equal(idle.items()[0].category, "idle");
    const asking = await pollOnce({ agents: new Map([["W1", { state: "permission" }]]) });
    assert.equal(asking.items()[0].category, "permission");
  });

  it("falls back to the notification when the agent is known only by its title glyph", async () => {
    const queue = await pollOnce({
      notifications: [idlePing, completion],
      agents: new Map([["W1", { state: null }]]),
    });
    assert.equal(queue.items()[0].category, "idle");
  });

  it("resurfaces a dismissed running card once the agent goes idle", async () => {
    const queue = new Queue();
    const state = { agents: new Map([["W1", { state: "running" }]]) };
    const cmuxApi = {
      listNotifications: async () => [],
      listWorkspaces: async () => workspaces,
      listTerminals: async () => [],
      listAgentStates: async () => state.agents,
      listBypassWorkspaceIds: async () => new Set(),
      readScreen: async () => null,
    };
    const monitor = new Monitor(queue, { cmuxApi, resolveWorktreeFn: async () => ({ isWorktree: false }) });

    await monitor.poll();
    queue.dismiss("synthetic-W1");
    state.agents = new Map([["W1", { state: "idle" }]]);
    await monitor.poll();

    assert.equal(queue.items().length, 1);
    assert.equal(queue.items()[0].category, "idle");
    assert.equal(queue.dismissedItems().length, 0);
  });
});
