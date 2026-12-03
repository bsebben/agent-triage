import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// tickets.client.js is a browser script, not a module, so it is evaluated in a vm sandbox.
let skillReady;
let skillChecks;
let posts;

const sandbox = {
  state: { tabStatus: { tickets: { available: true, pillStatuses: [] } }, tickets: [] },
  appConfig: {},
  queue: { innerHTML: "" },
  escapeHtml: (s) => String(s),
  workspaceLimitBanner: () => "",
  isAtWorkspaceLimit: () => false,
  claudeIcon: () => "",
  ensureSkill: async (id) => {
    skillChecks.push(id);
    return skillReady;
  },
  apiPost: (endpoint, body) => posts.push([endpoint, body]),
};
createContext(sandbox);
for (const file of ["../public/workspace-links.js", "../src/tabs/tickets.client.js"]) {
  runInContext(readFileSync(new URL(file, import.meta.url), "utf-8"), sandbox);
}

const ticket = (key, status) => ({ key, status, summary: `summary ${key}`, url: `https://x/${key}` });
const button = () => ({ disabled: false });

beforeEach(() => {
  skillReady = true;
  skillChecks = [];
  posts = [];
  sandbox.queue.innerHTML = "";
  sandbox.state.tickets = [{ key: "P-1", summary: "parent", url: "https://x/P-1", tickets: [ticket("P-2", "In Progress")] }];
});

describe("ticket sweep button", () => {
  it("renders in the filter bar when there are tickets", () => {
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-sweep-btn"/);
  });

  it("starts the skill in a new session once it is installed", async () => {
    await sandbox.startTicketSweep(button());
    assert.deepEqual(skillChecks, ["ticket-sweep"]);
    // The body is built inside the sandbox, so its prototype differs from the host's.
    assert.equal(
      JSON.stringify(posts),
      JSON.stringify([["agent-workspace", { prompt: "/agent-triage:ticket-sweep", name: "Ticket sweep" }]]),
    );
  });

  it("does not start a session when the skill isn't installed", async () => {
    skillReady = false;
    await sandbox.startTicketSweep(button());
    assert.deepEqual(posts, []);
  });

  it("ignores a click while the skill check is still running", async () => {
    const btn = button();
    btn.disabled = true;
    await sandbox.startTicketSweep(btn);
    assert.deepEqual(skillChecks, []);
    assert.deepEqual(posts, []);
  });

  it("re-enables the button after the check", async () => {
    const btn = button();
    await sandbox.startTicketSweep(btn);
    assert.equal(btn.disabled, false);
  });
});
