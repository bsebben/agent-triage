import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// pulls.client.js is a plain browser script rather than a module, so there is nothing to
// import. Evaluating it in a sandbox exercises the code the browser actually loads,
// instead of a copy in the test that could drift away from it.
const sandbox = { state: {}, appConfig: {} };
createContext(sandbox);
runInContext(
  readFileSync(new URL("../src/tabs/pulls.client.js", import.meta.url), "utf-8"),
  sandbox,
);
const { pullsBadge, prNeedsAction } = sandbox;

const pr = (url, extra = {}) => ({ url, status: "open", ci: "passing", ...extra });
const group = (repo, prs) => ({ repo, prs });

describe("pullsBadge", () => {
  const pulls = {
    mine: [group("a", [
      pr("https://x/a/1", { status: "approved" }),
      pr("https://x/a/2", { ci: "failing" }),
      pr("https://x/a/3"),
    ])],
    // Open PRs you already reviewed or are no longer requested on — must never be counted.
    reviewed: [group("b", [
      pr("https://x/b/1", { status: "comments" }),
      pr("https://x/b/2"),
      pr("https://x/b/9", { ci: "failing" }),
    ])],
    assigned: [group("b", [
      pr("https://x/b/1", { status: "comments" }),
      pr("https://x/b/3"),
    ])],
  };

  // Array.from runs in the host realm, so the result has the host's Array.prototype.
  // b.parts.map() would return a sandbox-realm array, which deepStrictEqual rejects on
  // prototype identity even when the contents match — same cross-realm trap as below.
  const texts = (b) => Array.from(b.parts, (p) => p.text);
  const variants = (b) => Array.from(b.parts, (p) => p.variant);

  it("renders two pills: own PRs needing action, then direct review requests", () => {
    const b = pullsBadge(pulls);
    assert.deepEqual(texts(b), ["2", "2"]);
    assert.deepEqual(variants(b), ["mine", "reviews"]);
    assert.equal(b.total, 4);
  });

  it("gives each pill its own tooltip, so colour is not the only cue", () => {
    const [mine, reviews] = pullsBadge(pulls).parts;
    assert.match(mine.title, /your PRs need action/);
    assert.match(reviews.title, /assigned directly as a reviewer/);
    assert.notEqual(mine.title, reviews.title);
  });

  it("uses two distinct colour variants", () => {
    // Guards the pairing the palette validator cleared; a regression to one variant
    // would silently make the two pills indistinguishable.
    assert.equal(new Set(variants(pullsBadge(pulls))).size, 2);
  });

  it("omits the mine pill entirely when no PR of yours needs action", () => {
    const onlyReviews = { mine: [], reviewed: [], assigned: [group("b", [pr("https://x/b/3")])] };
    const b = pullsBadge(onlyReviews);
    assert.deepEqual(texts(b), ["1"]);
    assert.deepEqual(variants(b), ["reviews"]);
  });

  it("omits the reviews pill entirely when nothing awaits your review", () => {
    const onlyMine = { mine: [group("a", [pr("https://x/a/1", { status: "approved" })])], reviewed: [], assigned: [] };
    const b = pullsBadge(onlyMine);
    assert.deepEqual(texts(b), ["1"]);
    assert.deepEqual(variants(b), ["mine"]);
  });

  it("never counts PRs that no longer await your review", () => {
    // b/9 is failing CI and lives only in `reviewed` — it must not reach the badge.
    const reviewedOnly = { mine: [], reviewed: pulls.reviewed, assigned: [] };
    const b = pullsBadge(reviewedOnly);
    assert.equal(b.total, 0);
    assert.equal(b.parts.length, 0);
  });

  it("dedupes a PR listed twice within a bucket", () => {
    const dupe = { mine: [group("a", [
      pr("https://x/a/1", { status: "approved" }),
      pr("https://x/a/1", { status: "approved" }),
    ])], reviewed: [], assigned: [] };
    assert.equal(pullsBadge(dupe).total, 1);
  });

  it("emits no pills and no tooltip when there is nothing to show", () => {
    const b = pullsBadge({});
    assert.equal(b.parts.length, 0);
    assert.equal(b.total, 0);
    assert.equal(b.title, "");
  });

  it("joins the pill tooltips for the tab-level tooltip", () => {
    const t = pullsBadge(pulls).title;
    assert.match(t, /need action/);
    assert.match(t, /assigned directly as a reviewer/);
    assert.match(t, / \u00b7 /);
  });

  it("puts ready-to-merge PRs in a leftmost ready pill and out of the needs-action pill", () => {
    const withReady = {
      mine: [group("a", [
        pr("https://x/a/1", { status: "approved", mergeable: true }),
        pr("https://x/a/2", { status: "comments", mergeable: true }),
        pr("https://x/a/3", { status: "approved" }),
      ])],
      reviewed: [],
      assigned: [group("b", [pr("https://x/b/3")])],
    };
    const b = pullsBadge(withReady);
    assert.deepEqual(variants(b), ["ready", "mine", "reviews"]);
    assert.deepEqual(texts(b), ["2", "1", "1"]);
    assert.equal(b.total, 4);
    assert.match(b.parts[0].title, /2 of your PRs are ready to merge/);
  });

  it("uses singular copy for one ready PR", () => {
    const one = { mine: [group("a", [pr("https://x/a/1", { mergeable: true })])], reviewed: [], assigned: [] };
    assert.equal(pullsBadge(one).parts[0].title, "1 of your PRs is ready to merge");
  });

  it("does not count a queued PR as ready", () => {
    const queued = { mine: [group("a", [pr("https://x/a/1", { status: "queued", mergeable: true })])], reviewed: [], assigned: [] };
    assert.equal(pullsBadge(queued).parts.length, 0);
  });

  it("leaves a queue-failed PR in needs-action rather than ready", () => {
    const failed = { mine: [group("a", [pr("https://x/a/1", { status: "queue_failed", mergeable: true })])], reviewed: [], assigned: [] };
    const b = pullsBadge(failed);
    assert.deepEqual(variants(b), ["mine"]);
  });

  it("uses singular copy for a count of one", () => {
    const one = {
      mine: [group("a", [pr("https://x/a/1", { status: "approved" })])],
      reviewed: [],
      assigned: [group("b", [pr("https://x/b/3")])],
    };
    const [mine, reviews] = pullsBadge(one).parts;
    assert.equal(mine.title, "1 of your PRs needs action");
    assert.equal(reviews.title, "1 PR where you're assigned directly as a reviewer");
  });
});

describe("prNeedsAction", () => {
  it("flags approved, commented, queue-failed, and failing-CI PRs", () => {
    for (const p of [{ status: "approved" }, { status: "comments" }, { status: "queue_failed" }, { ci: "failing" }]) {
      assert.equal(prNeedsAction(p), true, JSON.stringify(p));
    }
  });

  it("ignores plain open and draft PRs with healthy CI", () => {
    assert.equal(prNeedsAction({ status: "open", ci: "passing" }), false);
    assert.equal(prNeedsAction({ status: "draft", ci: "none" }), false);
  });
});
