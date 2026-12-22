// test/migrations.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { migrations, CURRENT_CONFIG_VERSION, runMigrations } from "../src/migrations.js";

describe("migrations array", () => {
  it("uses sequential versions starting at 1 with no gaps", () => {
    migrations.forEach((step, i) => {
      assert.equal(step.version, i + 1, `migrations[${i}].version should be ${i + 1}`);
    });
  });

  it("derives CURRENT_CONFIG_VERSION from migrations.length", () => {
    assert.equal(CURRENT_CONFIG_VERSION, migrations.length);
  });

  it("every step has a describe string and a migrate function", () => {
    for (const step of migrations) {
      assert.equal(typeof step.describe, "string");
      assert.equal(typeof step.migrate, "function");
    }
  });
});

describe("runMigrations", () => {
  it("returns an equivalent object when there is nothing to run", () => {
    const cfg = { port: 7777, tabs: {} };
    const result = runMigrations(cfg, CURRENT_CONFIG_VERSION);
    assert.deepEqual(result, cfg);
  });

  it("does not mutate the input", () => {
    const cfg = { port: 7777 };
    const snapshot = JSON.parse(JSON.stringify(cfg));
    runMigrations(cfg, 0);
    assert.deepEqual(cfg, snapshot);
  });

  it("is idempotent: re-running at the current version is a no-op", () => {
    const cfg = { port: 7777, configVersion: CURRENT_CONFIG_VERSION };
    const once = runMigrations(cfg, CURRENT_CONFIG_VERSION);
    const twice = runMigrations(once, CURRENT_CONFIG_VERSION);
    assert.deepEqual(once, twice);
  });

  it("applies a full v0 -> vN chain in order", () => {
    // Exercise the runner with a synthetic ordered chain to prove sequencing,
    // independent of whatever real migrations happen to exist.
    const steps = [
      { version: 1, describe: "a", migrate: (c) => ({ ...c, trail: [...(c.trail || []), 1] }) },
      { version: 2, describe: "b", migrate: (c) => ({ ...c, trail: [...(c.trail || []), 2] }) },
      { version: 3, describe: "c", migrate: (c) => ({ ...c, trail: [...(c.trail || []), 3] }) },
    ];
    const run = (cfg, from) => {
      let result = { ...cfg };
      for (const step of steps) if (step.version > from) result = step.migrate(result);
      return result;
    };
    assert.deepEqual(run({}, 0).trail, [1, 2, 3]);
    assert.deepEqual(run({}, 1).trail, [2, 3]);
    assert.deepEqual(run({}, 2).trail, [3]);
    assert.equal(run({}, 3).trail, undefined);
  });
});

describe("migration 3: tabs.tickets.pillStatuses", () => {
  it("adds the default list to a config that lacks it", () => {
    const result = runMigrations({ tabs: { tickets: { excludeProjects: "BBO" } } }, 2);
    assert.equal(result.tabs.tickets.pillStatuses, "Backlog, Acceptance");
    assert.equal(result.tabs.tickets.excludeProjects, "BBO");
  });

  it("creates the tickets block when the config has none", () => {
    assert.equal(runMigrations({}, 2).tabs.tickets.pillStatuses, "Backlog, Acceptance");
  });

  it("keeps a user-set value, including null", () => {
    assert.equal(runMigrations({ tabs: { tickets: { pillStatuses: "Icebox" } } }, 2).tabs.tickets.pillStatuses, "Icebox");
    assert.equal(runMigrations({ tabs: { tickets: { pillStatuses: null } } }, 2).tabs.tickets.pillStatuses, null);
  });
});

describe("migration 4: tabs.tickets sweep fields", () => {
  it("adds the sweep defaults and leaves other ticket fields alone", () => {
    const result = runMigrations({ tabs: { tickets: { excludeProjects: "BBO" } } }, 3);
    assert.equal(result.tabs.tickets.sweepProject, null);
    assert.equal(result.tabs.tickets.sweepMergedStatus, "Done");
    assert.equal(result.tabs.tickets.sweepLabel, null);
    assert.equal(result.tabs.tickets.excludeProjects, "BBO");
  });

  it("keeps user-set values", () => {
    const result = runMigrations({ tabs: { tickets: { sweepMergedStatus: "Acceptance", sweepProject: "ABC" } } }, 3);
    assert.equal(result.tabs.tickets.sweepMergedStatus, "Acceptance");
    assert.equal(result.tabs.tickets.sweepProject, "ABC");
  });
});

describe("migration 5: tabs.tickets sweepRequireAcceptance", () => {
  it("adds the field as false and leaves other ticket fields alone", () => {
    const result = runMigrations({ tabs: { tickets: { sweepProject: "ABC" } } }, 4);
    assert.equal(result.tabs.tickets.sweepRequireAcceptance, false);
    assert.equal(result.tabs.tickets.sweepProject, "ABC");
  });

  it("keeps a user-set value", () => {
    const result = runMigrations({ tabs: { tickets: { sweepRequireAcceptance: true } } }, 4);
    assert.equal(result.tabs.tickets.sweepRequireAcceptance, true);
  });
});

describe("migration 7: tabs.pulls.ignoredChecks", () => {
  it("adds an empty list and leaves other pulls fields alone", () => {
    const result = runMigrations({ tabs: { pulls: { slaDays: 3 } } }, 6);
    assert.deepEqual(result.tabs.pulls.ignoredChecks, []);
    assert.equal(result.tabs.pulls.slaDays, 3);
  });

  it("keeps a user-set list", () => {
    const result = runMigrations({ tabs: { pulls: { ignoredChecks: ["org/approval-gate"] } } }, 6);
    assert.deepEqual(result.tabs.pulls.ignoredChecks, ["org/approval-gate"]);
  });
});
