import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// Same approach as pulls-row-order.test.js: evaluate the browser script as loaded, in a sandbox.
const sandbox = {
  state: {},
  escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  isAtWorkspaceLimit: () => false,
  claudeIcon: () => "",
  timeAgo: () => "1m",
  render: () => {},
};
createContext(sandbox);
for (const file of ["../public/workspace-links.js", "../public/tab-workspaces.js"]) {
  runInContext(readFileSync(new URL(file, import.meta.url), "utf-8"), sandbox);
}
const { renderPinnedStrip, renderCard, renderGroupActions, togglePinnedRepo, dropPinnedRepoMember } = sandbox;

const REPO = "/home/user/my-project";

function member(id, overrides = {}) {
  return { id, workspaceId: `W-${id}`, workspaceTitle: `Agent ${id}`, category: "running", repoRoot: REPO, body: "", ...overrides };
}

function group(overrides = {}) {
  return { repoRoot: REPO, title: "my-project", attention: 0, items: [member("a"), member("b")], ...overrides };
}

describe("renderPinnedStrip with pinned repos", () => {
  beforeEach(() => {
    sandbox.state = {};
    runInContext("openPin = null", sandbox);
  });

  it("returns nothing when there are no pins and no pinned repos", () => {
    assert.equal(renderPinnedStrip([], []), "");
  });

  it("shows one pill with the repo name and member count, titled with the repo root", () => {
    const html = renderPinnedStrip([], [group()]);
    assert.match(html, /class="pin-pill pin-group-pill[^"]*"/);
    assert.match(html, /my-project · 2/);
    assert.match(html, /title="\/home\/user\/my-project"/);
  });

  it("marks a group pill with a dot while a member is waiting on you", () => {
    assert.doesNotMatch(renderPinnedStrip([], [group()]), /pin-badge/);
    const html = renderPinnedStrip([], [group({ awaiting: 1 })]);
    assert.match(html, /class="pin-badge"/);
    assert.match(html, /waiting on you/);
  });

  it("shows an attention badge only when a member waits on the user", () => {
    assert.doesNotMatch(renderPinnedStrip([], [group()]), /pin-attention/);
    assert.match(renderPinnedStrip([], [group({ attention: 1 })]), /class="pin-attention">1</);
  });

  it("renders members only once the repo is expanded", () => {
    assert.doesNotMatch(renderPinnedStrip([], [group()]), /Agent a/);
    togglePinnedRepo(REPO);
    const html = renderPinnedStrip([], [group()]);
    assert.match(html, /Agent a/);
    assert.match(html, /Agent b/);
    assert.match(html, /Unpin repo/);
    togglePinnedRepo(REPO);
    assert.doesNotMatch(renderPinnedStrip([], [group()]), /Agent a/);
  });

  it("escapes repo and workspace names", () => {
    togglePinnedRepo(REPO);
    const html = renderPinnedStrip([], [group({ title: "<b>x</b>", items: [member("a", { workspaceTitle: '"><img>' })] })]);
    assert.doesNotMatch(html, /<b>x<\/b>/);
    assert.match(html, /&lt;b&gt;x&lt;\/b&gt;/);
    assert.doesNotMatch(html, /"><img>/);
  });
});

describe("pinned popover", () => {
  const OTHER = "/home/user/other";
  const other = () => group({ repoRoot: OTHER, title: "other", items: [member("c", { repoRoot: OTHER })] });

  beforeEach(() => {
    sandbox.state = {};
    sandbox.focusAgent = () => {};
    runInContext("openPin = null", sandbox);
  });

  it("renders no popover or scrim while nothing is open", () => {
    const html = renderPinnedStrip([], [group()]);
    assert.doesNotMatch(html, /pin-popover|pin-scrim|has-open/);
  });

  it("opens one popover with a scrim and marks only its pill open", () => {
    togglePinnedRepo(REPO);
    const html = renderPinnedStrip([], [group(), other()]);
    assert.match(html, /class="pinned-strip has-open"/);
    assert.match(html, /class="pin-scrim" onclick="closePinnedPopover\(\)"/);
    assert.equal(html.match(/class="pin-popover"/g).length, 1);
    assert.equal(html.match(/pin-pill[^"]* open/g).length, 1);
    assert.match(html, /Agent a/);
    assert.doesNotMatch(html, /Agent c/);
  });

  it("swaps the open popover when another pill is clicked", () => {
    togglePinnedRepo(REPO);
    togglePinnedRepo(OTHER);
    const html = renderPinnedStrip([], [group(), other()]);
    assert.match(html, /Agent c/);
    assert.doesNotMatch(html, /Agent a/);
  });

  it("closes on a second click of the same pill and via closePinnedPopover", () => {
    togglePinnedRepo(REPO);
    togglePinnedRepo(REPO);
    assert.doesNotMatch(renderPinnedStrip([], [group()]), /pin-popover/);
    togglePinnedRepo(REPO);
    sandbox.closePinnedPopover();
    assert.doesNotMatch(renderPinnedStrip([], [group()]), /pin-popover/);
  });

  it("opens a pinned workspace's card in the popover, independent of selection", () => {
    const ws = member("w", { workspaceSelected: false });
    assert.doesNotMatch(renderPinnedStrip([ws], []), /class="card/);
    sandbox.togglePinnedWorkspace(ws.workspaceId);
    const html = renderPinnedStrip([ws], []);
    assert.match(html, /class="pin-popover"[^>]*>\s*<div class="card/);
    assert.match(html, /data-tip="Unpin"/);
  });

  it("forgets an open pin whose pinned item has gone away", () => {
    togglePinnedRepo(REPO);
    assert.doesNotMatch(renderPinnedStrip([], [other()]), /pin-popover/);
    assert.doesNotMatch(renderPinnedStrip([], [group(), other()]), /pin-popover/);
  });
});

describe("group header pin repo action", () => {
  const plainGroup = (overrides = {}) => ({ title: "my-project", directory: REPO, repoRoot: REPO, items: [], ...overrides });

  it("offers Pin repo on a repo group, reading the root from a data attribute", () => {
    const html = renderGroupActions(plainGroup());
    assert.match(html, /data-tip="Pin repo"/);
    assert.match(html, /data-repo-root="\/home\/user\/my-project"/);
    assert.match(html, /pinRepo\(this\.dataset\.repoRoot\)/);
  });

  it("pins the repo root, not the directory new sessions start in", () => {
    const html = renderGroupActions(plainGroup({ directory: "/home/user/elsewhere" }));
    assert.match(html, /data-repo-root="\/home\/user\/my-project"/);
    assert.match(html, /btn-new-session" data-cwd="\/home\/user\/elsewhere"/);
  });

  it("does not offer Pin repo for a group that is not a git repo", () => {
    assert.doesNotMatch(renderGroupActions(plainGroup({ repoRoot: null })), /Pin repo/);
  });

  it("runs the given prefix before every action so the Recent menu can close first", () => {
    const html = renderGroupActions(plainGroup(), "", "closeRecentMenu();");
    assert.match(html, /onclick="closeRecentMenu\(\);pinRepo\(/);
    assert.match(html, /onclick="closeRecentMenu\(\);newSession\(/);
    assert.match(html, /onclick="closeRecentMenu\(\);newWorkspace\(/);
  });

  it("keeps the new session and new terminal buttons", () => {
    const html = renderGroupActions(plainGroup());
    assert.match(html, /btn-new-session/);
    assert.match(html, /newWorkspace\(this\.dataset\.cwd\)/);
  });
});

describe("renderCard no longer offers a per-card Pin repo", () => {
  it("shows no Pin repo on an unpinned card", () => {
    assert.doesNotMatch(renderCard(member("a")), /Pin repo/);
  });

  it("keeps the individual Pin action on an unpinned card", () => {
    assert.match(renderCard(member("a")), /data-tip="Pin"/);
  });

  it("shows only Unpin on a pinned card", () => {
    const html = renderCard(member("a"), { isPinned: true });
    assert.match(html, /data-tip="Unpin"/);
    assert.doesNotMatch(html, /Pin repo/);
  });

  it("gives a group member card no individual pin action", () => {
    assert.doesNotMatch(renderCard(member("a"), { isGroupMember: true }), /data-tip="Pin"/);
  });
});

describe("renderPinnedStrip with an empty pinned repo", () => {
  const empty = () => group({ items: [], attention: 0 });

  beforeEach(() => {
    sandbox.state = {};
    runInContext("openPin = null", sandbox);
    sandbox.isAtWorkspaceLimit = () => false;
  });

  it("still shows a dimmed pill with a zero count and no attention badge", () => {
    const html = renderPinnedStrip([], [empty()]);
    assert.match(html, /pin-group-pill[^"]*empty/);
    assert.match(html, /my-project · 0/);
    assert.doesNotMatch(html, /pin-attention/);
  });

  it("offers new session, new terminal and unpin repo once expanded, starting at the repo root", () => {
    togglePinnedRepo(REPO);
    const html = renderPinnedStrip([], [empty()]);
    assert.match(html, /btn-new-session" data-cwd="\/home\/user\/my-project"/);
    assert.match(html, /newWorkspace\(this\.dataset\.cwd\)/);
    assert.match(html, /unpinRepo\(this\.dataset\.repoRoot\)/);
    assert.match(html, /No open workspaces/);
  });

  it("offers the same new-workspace buttons on a group that has members", () => {
    togglePinnedRepo(REPO);
    const html = renderPinnedStrip([], [group()]);
    assert.match(html, /btn-new-session" data-cwd="\/home\/user\/my-project"/);
    assert.doesNotMatch(html, /No open workspaces/);
  });

  it("disables the new-workspace buttons at the workspace limit", () => {
    sandbox.isAtWorkspaceLimit = () => true;
    togglePinnedRepo(REPO);
    const html = renderPinnedStrip([], [empty()]);
    assert.match(html, /btn-new-session"[^>]*disabled/);
  });

  it("escapes the repo root in the new-workspace buttons", () => {
    togglePinnedRepo('/home/user/"><img>');
    const html = renderPinnedStrip([], [group({ repoRoot: '/home/user/"><img>', items: [] })]);
    assert.doesNotMatch(html, /"><img>/);
  });
});

describe("dropPinnedRepoMember", () => {
  it("keeps a group that loses its last member, with a zero count", () => {
    const afterClose = dropPinnedRepoMember([group({ items: [member("a")] })], "W-a");
    assert.equal(afterClose.length, 1);
    assert.deepEqual(afterClose[0].items, []);
    assert.equal(afterClose[0].attention, 0);
  });

  it("removes a closed member and recomputes attention", () => {
    const groups = [
      group({ attention: 1, items: [member("a", { category: "permission" }), member("b")] }),
      { repoRoot: "/home/user/other", title: "other", attention: 0, items: [member("c", { repoRoot: "/home/user/other" })] },
    ];
    const afterA = dropPinnedRepoMember(groups, "W-a");
    assert.equal(afterA.length, 2);
    assert.deepEqual(afterA[0].items.map((i) => i.id), ["b"]);
    assert.equal(afterA[0].attention, 0);
    const afterC = dropPinnedRepoMember(afterA, "W-c");
    assert.deepEqual(afterC.map((g) => [g.title, g.items.length]), [["my-project", 1], ["other", 0]]);
  });
});
