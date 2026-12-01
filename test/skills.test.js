import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SKILLS, status, install, manualCommands } from "../src/skills.js";

const listing = (entries) => JSON.stringify(entries);

function fakeExec(handler, calls = []) {
  return (file, args, opts, cb) => {
    if (typeof opts === "function") cb = opts;
    calls.push([file, ...args]);
    let out;
    try {
      out = handler(file, args);
    } catch (err) {
      return cb(err);
    }
    cb(null, { stdout: out ?? "", stderr: "" });
  };
}

describe("skills registry", () => {
  it("registers pr-steward from the agent-triage marketplace", () => {
    const s = SKILLS.find((x) => x.id === "pr-steward");
    assert.equal(s.plugin, "agent-triage");
    assert.equal(s.marketplace, "agent-triage");
    assert.equal(s.invoke, "/agent-triage:pr-steward");
  });
});

describe("skills status", () => {
  it("is installed when the plugin is listed and enabled", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: true }]));
    assert.equal(await status("pr-steward", { execFileFn: exec }), true);
  });

  it("is not installed when the plugin is disabled", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: false }]));
    assert.equal(await status("pr-steward", { execFileFn: exec }), false);
  });

  it("ignores a same-named plugin from another marketplace", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@elsewhere", enabled: true }]));
    assert.equal(await status("pr-steward", { execFileFn: exec }), false);
  });

  it("is not installed when the list command fails or prints garbage", async () => {
    assert.equal(await status("pr-steward", { execFileFn: fakeExec(() => { throw new Error("boom"); }) }), false);
    assert.equal(await status("pr-steward", { execFileFn: fakeExec(() => "not json") }), false);
  });

  it("throws for an unknown skill id", async () => {
    await assert.rejects(() => status("nope", { execFileFn: fakeExec(() => "[]") }), /Unknown skill/);
  });
});

describe("skills install", () => {
  it("adds the marketplace then installs the plugin", async () => {
    const calls = [];
    const exec = fakeExec((file, args) => (args[1] === "list" ? listing([{ id: "agent-triage@agent-triage", enabled: true }]) : "{}"), calls);
    const result = await install("pr-steward", { execFileFn: exec, source: "owner/repo" });
    assert.equal(result.ok, true);
    assert.deepEqual(calls.map((c) => c.slice(0, 4).join(" ")).filter((c) => !c.includes(" list")), [
      "claude plugin marketplace add",
      "claude plugin install agent-triage@agent-triage",
    ]);
    assert.ok(calls[0].includes("owner/repo"));
  });

  it("returns the manual commands when a step fails", async () => {
    const exec = fakeExec((file, args) => {
      if (args[1] === "install") throw new Error("denied");
      return "{}";
    });
    const result = await install("pr-steward", { execFileFn: exec, source: "owner/repo" });
    assert.equal(result.ok, false);
    assert.match(result.error, /denied/);
    assert.deepEqual(result.manualCommands, manualCommands("pr-steward", "owner/repo"));
  });

  it("enables a plugin that installs but stays disabled", async () => {
    const calls = [];
    let enabled = false;
    const exec = fakeExec((file, args) => {
      if (args[1] === "enable") enabled = true;
      if (args[1] === "list") return listing([{ id: "agent-triage@agent-triage", enabled }]);
      return "{}";
    }, calls);
    const result = await install("pr-steward", { execFileFn: exec, source: "owner/repo" });
    assert.equal(result.ok, true);
    assert.ok(calls.some((c) => c[2] === "enable" && c[3] === "agent-triage@agent-triage"));
  });

  it("reports failure with the enable command when the plugin cannot be enabled", async () => {
    const exec = fakeExec((file, args) => {
      if (args[1] === "enable") throw new Error("no");
      if (args[1] === "list") return listing([{ id: "agent-triage@agent-triage", enabled: false }]);
      return "{}";
    });
    const result = await install("pr-steward", { execFileFn: exec, source: "owner/repo" });
    assert.equal(result.ok, false);
    assert.match(result.error, /enable/i);
    assert.ok(result.manualCommands.includes("claude plugin enable agent-triage@agent-triage"));
  });

  it("builds copy-paste commands for the marketplace and plugin", () => {
    assert.deepEqual(manualCommands("pr-steward", "owner/repo"), [
      "claude plugin marketplace add owner/repo",
      "claude plugin install agent-triage@agent-triage",
    ]);
  });
});
