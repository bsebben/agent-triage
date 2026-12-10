import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// tickets.client.js is a browser script, not a module, so it is evaluated in a vm sandbox.
let skillReady;
let skillChecks;
let opened;
let openOptions;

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
  setTimeout: () => 0,
  clearTimeout: () => {},
  openTicketSweepModal: async (options) => {
    opened += 1;
    openOptions.push(options);
  },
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
  opened = 0;
  openOptions = [];
  sandbox.queue.innerHTML = "";
  sandbox.state.tickets = [{ key: "P-1", summary: "parent", url: "https://x/P-1", tickets: [ticket("P-2", "In Progress")] }];
});

describe("ticket sweep button", () => {
  it("renders in the filter bar when there are tickets", () => {
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-sweep-btn"/);
  });

  it("marks the filter bar as the refresh button's slot so the two sit side by side", () => {
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-filter-bar" data-refresh-slot/);
  });

  it("spins while a sweep is running, even with the popup closed, and stops when it finishes", async () => {
    const serveJob = (job) => {
      sandbox.fetch = async () => ({ json: async () => ({ job }) });
    };
    serveJob({ phase: "previewing" });
    await sandbox.trackTicketSweep();
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-sweep-btn running"/);

    serveJob({ phase: "applying", moves: [] });
    await sandbox.trackTicketSweep();
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-sweep-btn running"/);

    serveJob({ phase: "preview", preview: {} });
    await sandbox.trackTicketSweep();
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-sweep-btn"/);
    assert.match(sandbox.queue.innerHTML, /class="sweep-spinner"/);
  });

  it("reopens the popup with the result when a watched run finishes, once", async () => {
    const serveJob = (job) => {
      sandbox.fetch = async () => ({ json: async () => ({ job }) });
    };
    serveJob({ phase: "previewing" });
    await sandbox.trackTicketSweep();
    assert.equal(opened, 0);

    serveJob({ phase: "preview", preview: {} });
    await sandbox.trackTicketSweep();
    assert.equal(opened, 1);
    assert.equal(JSON.stringify(openOptions), JSON.stringify([{ showExisting: true }]));

    await sandbox.trackTicketSweep();
    assert.equal(opened, 1);
  });

  it("reopens the popup when a run ends in an error", async () => {
    const serveJob = (job) => {
      sandbox.fetch = async () => ({ json: async () => ({ job }) });
    };
    serveJob({ phase: "applying", moves: [] });
    await sandbox.trackTicketSweep();
    serveJob({ phase: "error", failedDuring: "apply", error: "boom" });
    await sandbox.trackTicketSweep();
    assert.equal(opened, 1);
  });

  it("does not open the popup on load when no run was watched", async () => {
    sandbox.fetch = async () => ({ json: async () => ({ job: { phase: "preview", preview: {} } }) });
    await sandbox.trackTicketSweep();
    assert.equal(opened, 0);
  });

  it("treats an unreachable server as idle", async () => {
    sandbox.fetch = async () => {
      throw new Error("offline");
    };
    await sandbox.trackTicketSweep();
    sandbox.renderTickets();
    assert.match(sandbox.queue.innerHTML, /class="tickets-sweep-btn"/);
  });

  it("opens the sweep popup once the skill is installed", async () => {
    await sandbox.startTicketSweep(button());
    assert.deepEqual(skillChecks, ["ticket-sweep"]);
    assert.equal(opened, 1);
    assert.equal(JSON.stringify(openOptions), JSON.stringify([{ quietStart: true }]));
  });

  it("does not open the popup when the skill isn't installed", async () => {
    skillReady = false;
    await sandbox.startTicketSweep(button());
    assert.equal(opened, 0);
  });

  it("ignores a click while the skill check is still running", async () => {
    const btn = button();
    btn.disabled = true;
    await sandbox.startTicketSweep(btn);
    assert.deepEqual(skillChecks, []);
    assert.equal(opened, 0);
  });

  it("re-enables the button after the check", async () => {
    const btn = button();
    await sandbox.startTicketSweep(btn);
    assert.equal(btn.disabled, false);
  });
});
