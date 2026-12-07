import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// Same approach as pulls-badge.test.js: evaluate the browser scripts as loaded, in a sandbox.
// escapeHtml is defined by app.js in the browser; this stub covers the characters that matter.
const sandbox = {
  state: {},
  appConfig: {},
  escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  // renderPulls dependencies defined by other browser scripts.
  queue: { innerHTML: "" },
  workspaceLimitBanner: () => "",
  isAtWorkspaceLimit: () => false,
  renderWorkspacePill: () => "",
  workspaceForUrl: () => null,
  claudeIcon: () => "",
};
createContext(sandbox);
for (const file of ["../public/pull-icons.js", "../src/tabs/pulls.client.js"]) {
  runInContext(readFileSync(new URL(file, import.meta.url), "utf-8"), sandbox);
}
const { reviewerGroupsHtml, reviewsCell, statusCell, mergeReviewGroups, switchPullsTab, togglePullsPendingOnly } = sandbox;

const group = (extra = {}) => ({ approved: [], blocked: [], unresolvedThreads: 0, threadsSeen: 0, ...extra });
const reviewers = (human = {}, bot = {}, threadsTruncated = false, blockingThreads = 0) => ({
  human: group(human), bot: group(bot), blockingThreads, threadsTruncated,
});

describe("reviewerGroupsHtml", () => {
  it("renders nothing when there is nothing to show", () => {
    assert.equal(reviewerGroupsHtml(reviewers()), "");
  });

  it("renders only the groups that have indicators", () => {
    const html = reviewerGroupsHtml(reviewers({}, { approved: ["example-bot"] }));
    assert.match(html, /pull-rev-bot/);
    assert.doesNotMatch(html, /pull-rev-human/);
  });

  it("shows a muted 0+ on the human group when threads were cut off and none of the fetched ones are unresolved", () => {
    const html = reviewerGroupsHtml(reviewers({ threadsSeen: 10 }, {}, true));
    assert.match(html, /pull-rev-human/);
    assert.match(html, /pull-rev-unknown/);
    assert.match(html, />0\+</);
  });

  it("shows the 0+ marker only on the bot group when bots started every fetched thread", () => {
    const html = reviewerGroupsHtml(reviewers({}, { threadsSeen: 10 }, true));
    assert.doesNotMatch(html, /pull-rev-human/);
    assert.match(html, /pull-rev-bot/);
    assert.match(html, /pull-rev-unknown/);
  });

  it("shows the 0+ marker on both groups when both started fetched threads", () => {
    const html = reviewerGroupsHtml(reviewers({ threadsSeen: 4 }, { threadsSeen: 6 }, true));
    assert.match(html, /pull-rev-human/);
    assert.match(html, /pull-rev-bot/);
    assert.equal(html.match(/pull-rev-unknown/g).length, 2);
  });

  it("shows no 0+ marker when no group started any fetched thread", () => {
    assert.equal(reviewerGroupsHtml(reviewers({}, {}, true)), "");
  });

  it("does not add the 0+ marker when some unresolved threads were found", () => {
    const html = reviewerGroupsHtml(reviewers({ unresolvedThreads: 2, threadsSeen: 10 }, { threadsSeen: 3 }, true));
    assert.doesNotMatch(html, /pull-rev-unknown/);
    assert.match(html, />2\+</);
  });

  it("escapes reviewer logins in tooltips", () => {
    const html = reviewerGroupsHtml(reviewers({ blocked: ['"><img src=x onerror=alert(1)>'] }));
    assert.doesNotMatch(html, /<img/);
    assert.match(html, /&lt;img/);
  });
});

describe("statusCell", () => {
  const prWith = (status, rev) => ({ status, reviewers: rev });

  it("shows the blocked icon for a comments PR with a changes-requested review", () => {
    const html = statusCell(prWith("comments", reviewers({ blocked: ["bob"] })));
    assert.match(html, /status-blocked/);
    assert.match(html, /title="changes requested"/);
  });

  it("also treats a bot's changes-requested review as blocking", () => {
    assert.match(statusCell(prWith("comments", reviewers({}, { blocked: ["example-bot"] }))), /status-blocked/);
  });

  it("keeps the comments icon when an unresolved thread is from someone who has not approved", () => {
    const html = statusCell(prWith("comments", reviewers({ unresolvedThreads: 2 }, {}, false, 2)));
    assert.match(html, /status-comments/);
    assert.doesNotMatch(html, /status-blocked/);
  });

  it("shows the open icon for a comments PR whose only review is a bot approval", () => {
    assert.match(statusCell(prWith("comments", reviewers({}, { approved: ["example-bot"] }))), /status-open/);
  });

  it("shows the open icon for a comments PR with no reviewer feedback", () => {
    assert.match(statusCell(prWith("comments", reviewers())), /status-open/);
  });

  it("shows the open icon when every unresolved thread is from an approver", () => {
    const rev = reviewers({ approved: ["alice"], unresolvedThreads: 1 }, {}, false, 0);
    assert.match(statusCell(prWith("comments", rev)), /status-open/);
  });

  it("leaves other statuses alone even if reviewer data says blocked", () => {
    assert.match(statusCell(prWith("queued", reviewers({ blocked: ["bob"] }))), /status-queued/);
  });

  it("handles a PR with no reviewer data", () => {
    assert.match(statusCell({ status: "comments" }), /status-comments/);
  });
});

describe("reviewsCell", () => {
  const pr = (ci, rev = reviewers()) => ({ ci, reviewers: rev });

  it("holds a labelled CI pill even when nobody has reviewed", () => {
    const html = reviewsCell(pr("passing"));
    assert.match(html, /^<td class="pull-reviews">/);
    assert.match(html, /pull-ci-pill ci-passing/);
    assert.match(html, />CI</);
  });

  it("puts the reviewer groups before the CI pill", () => {
    const html = reviewsCell(pr("failing", reviewers({ blocked: ["bob"] })));
    assert.ok(html.indexOf("pull-rev-human") < html.indexOf("pull-ci-pill"));
    assert.match(html, /ci-failing/);
  });

  it("renders the CI pill when reviewer data is missing", () => {
    assert.match(reviewsCell({ ci: "running" }), /ci-running/);
  });

  it("marks a Reviews row you already reviewed", () => {
    const html = reviewsCell({ ci: "passing", requestedOfMe: false, reviewedByMe: true }, "reviews");
    assert.match(html, /pull-rev-yours/);
    assert.match(html, /title="You reviewed this PR"/);
  });

  it("marks a Reviews row whose request was withdrawn without a review", () => {
    const html = reviewsCell({ ci: "passing", requestedOfMe: false, reviewedByMe: false }, "reviews");
    assert.match(html, /title="Your review is no longer requested"/);
  });

  it("does not mark a pending review or a row outside the Reviews tab", () => {
    assert.doesNotMatch(reviewsCell({ ci: "passing", requestedOfMe: true }, "reviews"), /pull-rev-yours/);
    assert.doesNotMatch(reviewsCell({ ci: "passing", requestedOfMe: false }, "mine"), /pull-rev-yours/);
  });
});

describe("mergeReviewGroups", () => {
  it("merges groups by repo, keeping each PR once with the first bucket first", () => {
    const merged = mergeReviewGroups(
      [{ repo: "a", prs: [{ url: "u1" }] }],
      [{ repo: "a", prs: [{ url: "u1" }, { url: "u2" }] }, { repo: "b", prs: [{ url: "u3" }] }],
    );
    assert.deepEqual(JSON.parse(JSON.stringify(merged)), [
      { repo: "a", prs: [{ url: "u1" }, { url: "u2" }] },
      { repo: "b", prs: [{ url: "u3" }] },
    ]);
  });

  it("tolerates a missing bucket", () => {
    assert.equal(mergeReviewGroups(undefined, []).length, 0);
  });
});

describe("Reviews tab Pending only toggle", () => {
  const row = (url, extra = {}) => ({ url, number: 1, title: url, author: "someone", status: "open", ci: "passing", ...extra });
  sandbox.state.tabStatus = { pulls: { available: true } };
  sandbox.state.pulls = {
    mine: [],
    merged: [],
    assigned: [{ repo: "my-service", prs: [row("https://github.com/org/my-service/pull/1", { requestedOfMe: true })] }],
    reviewed: [{ repo: "my-service", prs: [row("https://github.com/org/my-service/pull/2", { requestedOfMe: false, reviewedByMe: true })] }],
  };

  it("is on by default and lists only PRs still awaiting your review", () => {
    switchPullsTab("reviews");
    const html = sandbox.queue.innerHTML;
    assert.match(html, /pulls-filter-btn active[^>]*>Pending only</);
    assert.match(html, /Reviews \(1\)/);
    assert.match(html, /pull\/1/);
    assert.doesNotMatch(html, /pull\/2/);
  });

  it("shows already-reviewed PRs too, marked, when switched off", () => {
    switchPullsTab("reviews");
    togglePullsPendingOnly();
    const html = sandbox.queue.innerHTML;
    assert.doesNotMatch(html, /pulls-filter-btn active/);
    assert.match(html, /Reviews \(2\)/);
    assert.match(html, /pull\/2/);
    assert.match(html, /pull-rev-yours/);
  });

  it("resets to on when switching sub-tabs", () => {
    switchPullsTab("reviews");
    togglePullsPendingOnly();
    switchPullsTab("reviews");
    assert.match(sandbox.queue.innerHTML, /pulls-filter-btn active/);
  });

  it("uses distinct empty-state copy for each mode", () => {
    const saved = sandbox.state.pulls;
    sandbox.state.pulls = { mine: [], merged: [], assigned: [], reviewed: [] };
    switchPullsTab("reviews");
    assert.match(sandbox.queue.innerHTML, /No review requests/);
    togglePullsPendingOnly();
    assert.match(sandbox.queue.innerHTML, /No open reviews/);
    sandbox.state.pulls = saved;
  });
});
