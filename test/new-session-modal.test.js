import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// A browser script, so it is evaluated in a vm sandbox.
const sandbox = {};
createContext(sandbox);
runInContext(readFileSync(new URL("../public/new-session-modal.js", import.meta.url), "utf-8"), sandbox);

describe("buildNewSessionBody", () => {
  it("starts a plain session when the prompt is empty or whitespace", () => {
    assert.deepEqual({ ...sandbox.buildNewSessionBody("/work/my-project", "", false) }, {
      command: "claude",
      cwd: "/work/my-project",
    });
    assert.equal(sandbox.buildNewSessionBody("/work/my-project", "  \n ", false).prompt, undefined);
  });

  it("includes the trimmed prompt when one is typed", () => {
    const body = sandbox.buildNewSessionBody("/work/my-project", "  fix the bug\n", false);
    assert.equal(body.prompt, "fix the bug");
  });

  it("sets dangerous only when requested and omits cwd when none is given", () => {
    const body = sandbox.buildNewSessionBody(undefined, "hi", true);
    assert.equal(body.dangerous, true);
    assert.equal("cwd" in body, false);
    assert.equal("dangerous" in sandbox.buildNewSessionBody(undefined, "hi", false), false);
  });
});

describe("newSessionModalTitle", () => {
  it("names the directory's basename", () => {
    assert.equal(sandbox.newSessionModalTitle("/work/my-project/"), "New Session — my-project");
  });

  it("falls back to a bare title without a directory", () => {
    assert.equal(sandbox.newSessionModalTitle(undefined), "New Session");
  });
});
