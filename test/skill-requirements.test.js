import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const src = readFileSync(new URL("../public/skill-requirements.js", import.meta.url), "utf-8");

function load({ skills, fetchFails = false }) {
  const dialogs = [];
  const sandbox = createContext({
    fetch: async () => {
      if (fetchFails) throw new Error("offline");
      return { ok: true, json: async () => skills };
    },
    openSkillDialog: undefined,
  });
  runInContext(src, sandbox);
  runInContext("openSkillDialog = (skill) => { __dialogs.push(skill.id); };", Object.assign(sandbox, { __dialogs: dialogs }));
  return { ensureSkill: sandbox.ensureSkill, dialogs };
}

describe("ensureSkill", () => {
  it("lets the action proceed when the skill is installed", async () => {
    const { ensureSkill, dialogs } = load({ skills: [{ id: "pr-steward", installed: true }] });
    assert.equal(await ensureSkill("pr-steward"), true);
    assert.deepEqual(dialogs, []);
  });

  it("opens the install dialog and blocks the action when it is missing", async () => {
    const { ensureSkill, dialogs } = load({ skills: [{ id: "pr-steward", installed: false }] });
    assert.equal(await ensureSkill("pr-steward"), false);
    assert.deepEqual(dialogs, ["pr-steward"]);
  });

  it("opens the dialog and blocks the action when the installed plugin predates the skill", async () => {
    const { ensureSkill, dialogs } = load({ skills: [{ id: "pr-explain", state: "outdated", installed: false }] });
    assert.equal(await ensureSkill("pr-explain"), false);
    assert.deepEqual(dialogs, ["pr-explain"]);
  });

  it("does not block the action when the status check itself fails", async () => {
    const { ensureSkill, dialogs } = load({ skills: [], fetchFails: true });
    assert.equal(await ensureSkill("pr-steward"), true);
    assert.deepEqual(dialogs, []);
  });

  it("does not block the action for a skill the server does not know", async () => {
    const { ensureSkill, dialogs } = load({ skills: [] });
    assert.equal(await ensureSkill("pr-steward"), true);
    assert.deepEqual(dialogs, []);
  });
});

function renderDialog(skill) {
  const elements = {};
  const panel = {
    innerHTML: "",
    querySelector: (selector) => (elements[selector] ||= { innerHTML: "", addEventListener() {} }),
    remove() {},
  };
  const sandbox = createContext({
    fetch: async () => ({ ok: true, json: async () => [] }),
    document: { createElement: () => panel },
    escapeHtml: (s) => String(s),
    openOverlay: () => () => {},
  });
  runInContext(src, sandbox);
  sandbox.openSkillDialog(skill);
  return { title: panel.innerHTML, body: elements[".modal-body"].innerHTML };
}

describe("openSkillDialog", () => {
  const adds = [
    { id: "ticket-sweep", name: "Ticket sweep", description: "Moves tickets." },
    { id: "pr-discuss", name: "PR discuss", description: "Talks a PR through." },
  ];

  it("titles an update after the plugin and lists every skill it adds", () => {
    const { title, body } = renderDialog({
      id: "ticket-sweep", name: "Ticket sweep", state: "outdated", pluginName: "Agent Triage", adds, manualCommands: ["claude plugin update x"],
    });
    assert.match(title, /Update the Agent Triage plugin\?/);
    assert.doesNotMatch(title, /Ticket sweep/);
    assert.match(body, /<li><strong>Ticket sweep<\/strong>: Moves tickets\.<\/li>/);
    assert.match(body, /<li><strong>PR discuss<\/strong>: Talks a PR through\.<\/li>/);
    assert.match(body, /claude plugin update x/);
  });

  it("titles an install after the plugin too", () => {
    const { title } = renderDialog({
      id: "ticket-sweep", name: "Ticket sweep", state: "missing", pluginName: "Agent Triage", adds, manualCommands: [],
    });
    assert.match(title, /Install the Agent Triage plugin\?/);
  });

  it("falls back to the requested skill when the server sends no list", () => {
    const { body } = renderDialog({
      id: "ticket-sweep", name: "Ticket sweep", description: "Moves tickets.", state: "outdated", manualCommands: [],
    });
    assert.match(body, /<li><strong>Ticket sweep<\/strong>: Moves tickets\.<\/li>/);
  });
});
