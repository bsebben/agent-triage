import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { stackInfo } from "../src/tabs/pulls.js";

// Same approach as pulls-row-order.test.js: evaluate the browser scripts as loaded, in a sandbox.
const sandbox = {
  state: {},
  appConfig: {},
  escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  isAtWorkspaceLimit: () => false,
  claudeIcon: () => "",
};
createContext(sandbox);
for (const file of ["../public/workspace-links.js", "../public/pull-icons.js", "../src/tabs/pulls.client.js"]) {
  runInContext(readFileSync(new URL(file, import.meta.url), "utf-8"), sandbox);
}
const { filterGroupsByStatus, groupStacks, renderPullGroup } = sandbox;

function pr(number, { stack, position, size = null, base = "main", status = "open" } = {}) {
  return {
    number,
    title: `PR ${number}`,
    url: `https://example.com/pr/${number}`,
    author: "someone",
    repoWithOwner: "example/my-project",
    branch: `branch-${number}`,
    stack: position === undefined ? null : { id: stack ?? null, position, size, base },
    status,
    ci: "none",
    reviewers: null,
  };
}

// Plain-object copy: values from the vm context have different prototypes, which deepEqual rejects.
function shape(prs) {
  return JSON.parse(JSON.stringify(groupStacks(prs).map((b) =>
    b.layers ? { layers: b.layers.map((p) => p.number) } : { prs: b.prs.map((p) => p.number) })));
}

describe("groupStacks", () => {
  it("orders a stack with its base PR last and places it where its first-sorted PR was", () => {
    assert.deepEqual(shape([
      pr(1),
      pr(12, { stack: "a", position: 3 }),
      pr(2),
      pr(10, { stack: "a", position: 1 }),
      pr(11, { stack: "a", position: 2 }),
      pr(3),
    ]), [{ prs: [1] }, { layers: [12, 11, 10] }, { prs: [2, 3] }]);
  });

  it("keeps two interleaved stacks in one repo separate", () => {
    assert.deepEqual(shape([
      pr(21, { stack: "b", position: 2 }),
      pr(10, { stack: "a", position: 1 }),
      pr(20, { stack: "b", position: 1 }),
      pr(11, { stack: "a", position: 2 }),
    ]), [{ layers: [21, 20] }, { layers: [11, 10] }]);
  });

  it("leaves a stacked PR with no other listed layer as a normal row", () => {
    assert.deepEqual(shape([pr(1), pr(11, { stack: "a", position: 2 }), pr(2)]), [{ prs: [1, 11, 2] }]);
  });

  it("does not group stacked PRs whose stack id is unknown", () => {
    assert.deepEqual(shape([pr(10, { position: 1 }), pr(11, { position: 2 })]), [{ prs: [10, 11] }]);
  });
});

describe("renderPullGroup with a stack", () => {
  const layers = [
    pr(11, { stack: "a", position: 2, size: 3 }),
    pr(10, { stack: "a", position: 1, size: 3 }),
  ];
  const group = { repo: "my-project", prs: [...layers, pr(1)] };

  for (const subTab of ["mine", "reviews", "merged"]) {
    it(`boxes the stack with numbered layers in the ${subTab} tab`, () => {
      const html = renderPullGroup(group, false, subTab, null);
      assert.equal(html.match(/class="pull-stack-block"/g).length, 1);
      assert.match(html, /Stack · 2 of 3 PRs/);
      assert.match(html, /title="Layer 2 of 3 in a stack"[^>]*>2<[\s\S]*title="Layer 1 of 3 in a stack"[^>]*>1</);
      assert.match(html, /PR 11<[\s\S]*PR 10<[\s\S]*class="pull-stack-base"[^>]*>main<[\s\S]*PR 1</);
      assert.equal(html.match(/class="pull-stack-base"/g).length, 1);
      assert.doesNotMatch(html, /pull-stack-slot/);
      assert.match(html, /pulls-repo-count">\(3\)</);
    });
  }

  it("keeps one box when the status filter hides a middle layer", () => {
    const stack = [
      pr(10, { stack: "a", position: 1, size: 3 }),
      pr(11, { stack: "a", position: 2, size: 3, status: "approved" }),
      pr(12, { stack: "a", position: 3, size: 3 }),
    ];
    const [filtered] = filterGroupsByStatus([{ repo: "my-project", prs: stack }], "open");
    const html = renderPullGroup(filtered, false, "mine", null);
    assert.equal(html.match(/class="pull-stack-block"/g).length, 1);
    assert.match(html, /Stack · 2 of 3 PRs/);
    assert.match(html, /title="Layer 3 of 3 in a stack"[\s\S]*title="Layer 1 of 3 in a stack"/);
    assert.doesNotMatch(html, /PR 11/);
  });

  it("keeps one box for merged layers that GitHub retargeted to the default branch", () => {
    const repository = { defaultBranchRef: { name: "main" } };
    const prs = [3, 2, 1].map((position) => ({
      ...pr(9 + position, { status: "merged" }),
      ...stackInfo({ baseRefName: "main", repository, stackEntry: { position }, stack: { id: "a", size: 3 } }),
    }));
    assert.deepEqual(shape(prs), [{ layers: [12, 11, 10] }]);
    const html = renderPullGroup({ repo: "my-project", prs }, false, "merged", null);
    assert.equal(html.match(/class="pull-stack-block"/g).length, 1);
    assert.match(html, /Stack · 3 PRs/);
  });

  it("counts only PRs when the whole stack is listed", () => {
    const prs = layers.map((p) => ({ ...p, stack: { ...p.stack, size: 2 } }));
    assert.match(renderPullGroup({ repo: "my-project", prs }, false, "mine", null), /Stack · 2 PRs/);
  });

  it("escapes the branch the stack merges into", () => {
    const prs = layers.map((p) => ({ ...p, stack: { ...p.stack, base: "release/<b>" } }));
    assert.match(renderPullGroup({ repo: "my-project", prs }, false, "mine", null), /class="pull-stack-base"[^>]*>release\/&lt;b&gt;</);
  });

  it("keeps the slot pill and no box for a lone stacked PR", () => {
    const html = renderPullGroup({ repo: "my-project", prs: [layers[0]] }, false, "mine", null);
    assert.doesNotMatch(html, /pull-stack-block|pull-stack-layer|pull-stack-base/);
    assert.match(html, /pull-stack-slot">2 of 3</);
  });
});
