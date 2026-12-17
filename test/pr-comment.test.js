import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { resolveOffBaseComment, findCommentablePr, postOffBaseComment } from "../src/pr-comment.js";

const url = "https://example.com/o/r/pull/7";
const dataWith = (bucket, pr) => ({ mine: [], merged: [], assigned: [], reviewed: [], [bucket]: [{ repo: "r", prs: [pr] }] });

describe("resolveOffBaseComment", () => {
  it("prefers config over the env var", () => {
    assert.equal(resolveOffBaseComment({ offBaseComment: "from config" }, { OFF_BASE_COMMENT: "from env" }), "from config");
  });

  it("falls back to the env var", () => {
    assert.equal(resolveOffBaseComment({ offBaseComment: null }, { OFF_BASE_COMMENT: "from env" }), "from env");
  });

  it("is null when unset or blank", () => {
    assert.equal(resolveOffBaseComment({ offBaseComment: null }, {}), null);
    assert.equal(resolveOffBaseComment({ offBaseComment: "   " }, {}), null);
  });
});

describe("findCommentablePr", () => {
  it("finds an off-base PR in the reviews buckets", () => {
    assert.ok(findCommentablePr(dataWith("reviewed", { url, offBase: "feature" }), url));
    assert.ok(findCommentablePr(dataWith("assigned", { url, offBase: "feature" }), url));
  });

  it("rejects a PR on the default base or inside a stack", () => {
    assert.equal(findCommentablePr(dataWith("reviewed", { url, offBase: null }), url), null);
  });

  it("rejects the viewer's own and merged PRs", () => {
    assert.equal(findCommentablePr(dataWith("mine", { url, offBase: "feature" }), url), null);
    assert.equal(findCommentablePr(dataWith("merged", { url, offBase: "feature" }), url), null);
  });

  it("rejects an unknown url", () => {
    assert.equal(findCommentablePr(dataWith("reviewed", { url, offBase: "feature" }), "https://example.com/other"), null);
  });
});

describe("postOffBaseComment", () => {
  const data = dataWith("reviewed", { url, offBase: "feature" });

  it("posts the configured text through gh as a single argument", async () => {
    const calls = [];
    const result = await postOffBaseComment({ url, data, comment: "use a stack", exec: async (...a) => { calls.push(a); } });
    assert.equal(result.ok, true);
    assert.deepEqual(calls[0].slice(0, 2), ["gh", ["pr", "review", url, "--comment", "--body", "use a stack"]]);
  });

  it("refuses when no comment is configured", async () => {
    const result = await postOffBaseComment({ url, data, comment: null, exec: async () => assert.fail("must not post") });
    assert.equal(result.status, 400);
  });

  it("refuses an ineligible PR without calling gh", async () => {
    const result = await postOffBaseComment({
      url, data: dataWith("reviewed", { url, offBase: null }), comment: "x", exec: async () => assert.fail("must not post"),
    });
    assert.equal(result.status, 409);
  });

  it("reports a gh failure", async () => {
    const result = await postOffBaseComment({ url, data, comment: "x", exec: async () => { throw Object.assign(new Error("boom"), { stderr: "no auth\n" }); } });
    assert.deepEqual([result.ok, result.status, result.error], [false, 502, "no auth"]);
  });
});

describe("offBaseComment action", () => {
  const src = readFileSync(new URL("../public/actions.js", import.meta.url), "utf-8");
  const { prActions, isActionAvailable } = runInContext(`${src}\n({ prActions, isActionAvailable })`, createContext({}));
  const action = prActions.find((a) => a.id === "offBaseComment");
  const ctx = { offBaseComment: "use a stack" };

  it("shows only for off-base PRs in the reviews buckets with a configured comment", () => {
    assert.equal(isActionAvailable(action, "reviewed", { offBase: "feature" }, ctx), true);
    assert.equal(isActionAvailable(action, "assigned", { offBase: "feature" }, ctx), true);
    assert.equal(isActionAvailable(action, "mine", { offBase: "feature" }, ctx), false);
    assert.equal(isActionAvailable(action, "merged", { offBase: "feature" }, ctx), false);
    assert.equal(isActionAvailable(action, "reviewed", { offBase: null }, ctx), false);
    assert.equal(isActionAvailable(action, "reviewed", { offBase: "feature" }, { offBaseComment: null }), false);
    assert.equal(isActionAvailable(action, "reviewed", { offBase: "feature" }, undefined), false);
  });
});
