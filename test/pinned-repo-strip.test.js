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
const { renderPinnedStrip, renderCard, togglePinnedRepo, dropPinnedRepoMember } = sandbox;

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
    runInContext("expandedPinnedRepos.clear()", sandbox);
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

describe("renderCard pin repo action", () => {
  it("offers Pin repo for a workspace in a repo, reading the root from a data attribute", () => {
    const html = renderCard(member("a"));
    assert.match(html, /data-tip="Pin repo"/);
    assert.match(html, /data-repo-root="\/home\/user\/my-project"/);
    assert.match(html, /pinRepo\(this\.dataset\.repoRoot\)/);
  });

  it("does not offer Pin repo without a repo root", () => {
    assert.doesNotMatch(renderCard(member("a", { repoRoot: null })), /Pin repo/);
  });

  it("does not offer Pin repo on the host", () => {
    assert.doesNotMatch(renderCard(member("a", { isHost: true })), /Pin repo/);
  });

  it("gives a group member card no individual pin or pin repo action", () => {
    const html = renderCard(member("a"), { isGroupMember: true });
    assert.doesNotMatch(html, /data-tip="Pin"/);
    assert.doesNotMatch(html, /Pin repo/);
  });
});

describe("renderPinnedStrip with an empty pinned repo", () => {
  const empty = () => group({ items: [], attention: 0 });

  beforeEach(() => {
    sandbox.state = {};
    runInContext("expandedPinnedRepos.clear()", sandbox);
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
