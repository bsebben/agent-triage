import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// Same approach as pulls-badge.test.js: evaluate the browser script as loaded, in a sandbox.
const src = readFileSync(new URL("../public/actions.js", import.meta.url), "utf-8");
const sandbox = createContext({});
const { prActions, isActionAvailable } = runInContext(`${src}\n({ prActions, isActionAvailable })`, sandbox);

const pr = { url: "https://example.com/o/r/pull/7", number: 7, branch: "feature-x" };
const autopilot = prActions.find((a) => a.id === "autopilot");

describe("autopilot PR action", () => {
  it("replaces the separate CI, conflict and review-comment actions", () => {
    const ids = prActions.map((a) => a.id);
    assert.ok(ids.includes("autopilot"));
    for (const removed of ["ciFix", "refine", "updateFromMain"]) {
      assert.ok(!ids.includes(removed), `${removed} should be gone`);
    }
  });

  it("starts the pr-steward skill on the PR url", () => {
    assert.ok(autopilot.prompt(pr).startsWith("/pr-steward https://example.com/o/r/pull/7"));
  });

  it("falls back to a read-only report when the skill is not installed", () => {
    const prompt = autopilot.prompt(pr);
    assert.match(prompt, /isn't installed/i);
    assert.match(prompt, /make no changes/i);
    assert.match(prompt, /never merge/i);
    assert.match(prompt, /mark.*ready for review/i);
  });

  it("is the only prompt that mentions pr-steward", () => {
    for (const a of prActions.filter((x) => x.id !== "autopilot")) {
      assert.doesNotMatch(a.prompt(pr), /pr-steward/);
    }
  });
});

describe("isActionAvailable", () => {
  it("offers autopilot only for the viewer's own PRs", () => {
    assert.equal(isActionAvailable(autopilot, "mine"), true);
    assert.equal(isActionAvailable(autopilot, "reviews"), false);
    assert.equal(isActionAvailable(autopilot, "assigned"), false);
    assert.equal(isActionAvailable(autopilot, "merged"), false);
  });

  it("offers every other action in every bucket", () => {
    const discuss = prActions.find((a) => a.id === "discuss");
    for (const bucket of ["mine", "reviews", "assigned", "merged"]) {
      assert.equal(isActionAvailable(discuss, bucket), true);
    }
  });
});
