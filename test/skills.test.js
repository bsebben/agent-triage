import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SKILLS, describe as describeSkill, status, install, manualCommands, updateCommands } from "../src/skills.js";

const PLUGIN_SKILLS = join(fileURLToPath(new URL(".", import.meta.url)), "..", "plugins/agent-triage/skills");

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

  it("registers pr-explain from the agent-triage marketplace", () => {
    const s = SKILLS.find((x) => x.id === "pr-explain");
    assert.equal(s.plugin, "agent-triage");
    assert.equal(s.marketplace, "agent-triage");
    assert.equal(s.invoke, "/agent-triage:pr-explain");
  });

  it("registers pr-discuss from the agent-triage marketplace", () => {
    const s = SKILLS.find((x) => x.id === "pr-discuss");
    assert.equal(s.plugin, "agent-triage");
    assert.equal(s.marketplace, "agent-triage");
    assert.equal(s.invoke, "/agent-triage:pr-discuss");
  });

  it("registers ticket-sweep from the agent-triage marketplace", () => {
    const s = SKILLS.find((x) => x.id === "ticket-sweep");
    assert.equal(s.plugin, "agent-triage");
    assert.equal(s.marketplace, "agent-triage");
    assert.equal(s.invoke, "/agent-triage:ticket-sweep");
  });

  it("registers only skills the plugin ships", () => {
    for (const s of SKILLS) {
      assert.ok(existsSync(join(PLUGIN_SKILLS, s.id, "SKILL.md")), `${s.id}: missing SKILL.md`);
    }
  });
});

// A plugin cache directory shipping only the given skills, like Claude Code's per-commit cache.
function cachedPlugin(skillIds) {
  const dir = mkdtempSync(join(tmpdir(), "agent-triage-plugin-"));
  for (const id of skillIds) {
    mkdirSync(join(dir, "skills", id), { recursive: true });
    writeFileSync(join(dir, "skills", id, "SKILL.md"), "---\nname: x\n---\n");
  }
  return dir;
}

describe("skills status", () => {
  it("is installed when the plugin is listed and enabled", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: true }]));
    assert.equal(await status("pr-steward", { execFileFn: exec }), "installed");
  });

  it("is installed when the cached plugin ships the skill", async () => {
    const installPath = cachedPlugin(["pr-steward", "pr-explain"]);
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: true, installPath }]));
    assert.equal(await status("pr-explain", { execFileFn: exec }), "installed");
  });

  it("is outdated when the cached plugin predates the skill", async () => {
    const installPath = cachedPlugin(["pr-steward"]);
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: true, installPath }]));
    assert.equal(await status("pr-explain", { execFileFn: exec }), "outdated");
    assert.equal(await status("pr-steward", { execFileFn: exec }), "installed");
  });

  it("lists the registered skills the cached plugin lacks as what an update adds", async () => {
    const installPath = cachedPlugin(["pr-steward", "pr-explain"]);
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: true, installPath }]));
    const { state, adds } = await describeSkill("ticket-sweep", { execFileFn: exec });
    assert.equal(state, "outdated");
    assert.deepEqual(adds.map((a) => a.id), SKILLS.map((s) => s.id).filter((id) => id !== "pr-steward" && id !== "pr-explain"));
    assert.ok(adds.every((a) => a.name && a.description));
  });

  it("lists every registered skill as what a fresh install adds", async () => {
    const { state, adds } = await describeSkill("pr-steward", { execFileFn: fakeExec(() => "[]") });
    assert.equal(state, "missing");
    assert.deepEqual(adds.map((a) => a.id), SKILLS.map((s) => s.id));
  });

  it("adds nothing when the skill is installed", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: true }]));
    assert.deepEqual((await describeSkill("pr-steward", { execFileFn: exec })).adds, []);
  });

  it("is missing when the plugin is disabled", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@agent-triage", enabled: false }]));
    assert.equal(await status("pr-steward", { execFileFn: exec }), "missing");
  });

  it("ignores a same-named plugin from another marketplace", async () => {
    const exec = fakeExec(() => listing([{ id: "agent-triage@elsewhere", enabled: true }]));
    assert.equal(await status("pr-steward", { execFileFn: exec }), "missing");
  });

  it("is missing when the list command fails or prints garbage", async () => {
    assert.equal(await status("pr-steward", { execFileFn: fakeExec(() => { throw new Error("boom"); }) }), "missing");
    assert.equal(await status("pr-steward", { execFileFn: fakeExec(() => "not json") }), "missing");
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
    assert.ok(calls.find((c) => c[2] === "marketplace").includes("owner/repo"));
  });

  it("updates instead of installing when the cached plugin predates the skill", async () => {
    const calls = [];
    const stale = cachedPlugin(["pr-steward"]);
    const fresh = cachedPlugin(["pr-steward", "pr-explain"]);
    let installPath = stale;
    const exec = fakeExec((file, args) => {
      if (args[1] === "update") installPath = fresh;
      if (args[1] === "list") return listing([{ id: "agent-triage@agent-triage", enabled: true, installPath }]);
      return "{}";
    }, calls);
    const result = await install("pr-explain", { execFileFn: exec, source: "owner/repo" });
    assert.equal(result.ok, true);
    assert.deepEqual(calls.map((c) => c.join(" ")).filter((c) => !c.includes(" list")), [
      "claude plugin marketplace update agent-triage",
      "claude plugin update agent-triage@agent-triage",
    ]);
    assert.deepEqual(result.manualCommands, updateCommands("pr-explain"));
  });

  it("reports failure with the update commands when the update leaves the skill missing", async () => {
    const installPath = cachedPlugin(["pr-steward"]);
    const exec = fakeExec((file, args) =>
      args[1] === "list" ? listing([{ id: "agent-triage@agent-triage", enabled: true, installPath }]) : "{}"
    );
    const result = await install("pr-explain", { execFileFn: exec, source: "owner/repo" });
    assert.equal(result.ok, false);
    assert.match(result.error, /still doesn't include/);
    assert.deepEqual(result.manualCommands, updateCommands("pr-explain"));
  });

  it("builds copy-paste commands for updating a stale plugin", () => {
    assert.deepEqual(updateCommands("pr-explain"), [
      "claude plugin marketplace update agent-triage",
      "claude plugin update agent-triage@agent-triage",
    ]);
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
