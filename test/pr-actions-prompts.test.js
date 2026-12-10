import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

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

  it("starts the namespaced pr-steward skill on the PR url", () => {
    assert.ok(autopilot.prompt(pr).startsWith("/agent-triage:pr-steward https://example.com/o/r/pull/7"));
  });

  it("requires the pr-steward skill instead of carrying a fallback", () => {
    assert.equal(autopilot.requires, "pr-steward");
    assert.doesNotMatch(autopilot.prompt(pr), /isn't installed/i);
  });

  it("restates that it never merges or marks the PR ready", () => {
    const prompt = autopilot.prompt(pr);
    assert.match(prompt, /never merge/i);
    assert.match(prompt, /mark.*ready for review/i);
  });

  it("explains what it does and what it never does, for the button's hover text", () => {
    const text = autopilot.description;
    for (const part of [/merge conflicts/i, /CI/, /review/i, /pushes/i, /never merges/i, /ready for review/i]) {
      assert.match(text, part);
    }
  });

  it("is the only action that mentions or requires pr-steward", () => {
    for (const a of prActions.filter((x) => x.id !== "autopilot" && x.prompt)) {
      assert.doesNotMatch(a.prompt(pr), /pr-steward/);
      assert.notEqual(a.requires, "pr-steward");
    }
  });
});

describe("explain PR action", () => {
  const explain = prActions.find((a) => a.id === "explain");

  it("starts the namespaced pr-explain skill on the PR url", () => {
    assert.equal(explain.prompt(pr), "/agent-triage:pr-explain https://example.com/o/r/pull/7");
  });

  it("requires the pr-explain skill", () => {
    assert.equal(explain.requires, "pr-explain");
  });
});

describe("discuss PR action", () => {
  const discuss = prActions.find((a) => a.id === "discuss");

  it("starts the namespaced pr-discuss skill on the PR url", () => {
    assert.equal(discuss.prompt(pr), "/agent-triage:pr-discuss https://example.com/o/r/pull/7");
  });

  it("requires the pr-discuss skill", () => {
    assert.equal(discuss.requires, "pr-discuss");
  });

  it("absorbs the separate status update action", () => {
    assert.ok(!prActions.some((a) => a.id === "status"));
  });

  it("describes the status-then-discuss behavior for the button's hover text", () => {
    assert.match(discuss.description, /status/i);
    assert.match(discuss.description, /talks the PR through/i);
  });
});

describe("skill requirements", () => {
  it("only autopilot, discuss and explain require a skill", () => {
    const requiring = prActions.filter((a) => a.requires).map((a) => a.id);
    assert.deepEqual([...requiring].sort(), ["autopilot", "discuss", "explain"]);
  });
});

describe("isActionAvailable", () => {
  it("offers autopilot only for the viewer's own PRs", () => {
    assert.equal(isActionAvailable(autopilot, "mine"), true);
    assert.equal(isActionAvailable(autopilot, "reviewed"), false);
    assert.equal(isActionAvailable(autopilot, "assigned"), false);
    assert.equal(isActionAvailable(autopilot, "merged"), false);
  });

  it("offers every other action in every bucket", () => {
    const discuss = prActions.find((a) => a.id === "discuss");
    for (const bucket of ["mine", "assigned", "reviewed", "merged"]) {
      assert.equal(isActionAvailable(discuss, bucket), true);
    }
  });
});
