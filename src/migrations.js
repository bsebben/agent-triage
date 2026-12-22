// src/migrations.js
//
// Forward-only config migrations keyed by an integer `configVersion`.
// Each step transforms a config object from `version - 1` to `version`.
// The runner is pure (no disk I/O) so it can be unit-tested in isolation;
// the load-time backup + write side effects live in config.js `maybeMigrate`.

/**
 * Ordered migration steps. Each entry:
 *   { version: N, describe: string, migrate(cfg) => newCfg }
 *
 * Rules enforced by tests:
 *   - versions are sequential starting at 1 (migrations[i].version === i + 1)
 *   - migrate() must be pure and return a new object (no mutation)
 *
 * Ships empty: the machinery is inert until the first config-shape change
 * adds step 1.
 */
export const migrations = [
  {
    version: 1,
    describe: "add tabs.pulls deploy-status fields (deployStatus default on, deployStatusUrl default null)",
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          pulls: { deployStatus: true, deployStatusUrl: null, ...cfg.tabs?.pulls },
        },
      };
    },
  },
  {
    version: 2,
    describe: "add tabs.pulls.slaDays (default 2 days)",
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          pulls: { slaDays: 2, ...cfg.tabs?.pulls },
        },
      };
    },
  },
  {
    version: 3,
    describe: 'add tabs.tickets.pillStatuses (default "Backlog, Acceptance")',
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          tickets: { pillStatuses: "Backlog, Acceptance", ...cfg.tabs?.tickets },
        },
      };
    },
  },
  {
    version: 4,
    describe: 'add tabs.tickets sweep fields (sweepProject null, sweepMergedStatus "Done", sweepLabel null)',
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          tickets: { sweepProject: null, sweepMergedStatus: "Done", sweepLabel: null, ...cfg.tabs?.tickets },
        },
      };
    },
  },
  {
    version: 5,
    describe: "add tabs.tickets.sweepRequireAcceptance (false)",
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          tickets: { sweepRequireAcceptance: false, ...cfg.tabs?.tickets },
        },
      };
    },
  },
  {
    version: 6,
    describe: "add tabs.pulls.offBaseComment (null)",
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          pulls: { offBaseComment: null, ...cfg.tabs?.pulls },
        },
      };
    },
  },
  {
    version: 7,
    describe: "add tabs.pulls.ignoredChecks (empty list)",
    migrate(cfg) {
      return {
        ...cfg,
        tabs: {
          ...cfg.tabs,
          pulls: { ignoredChecks: [], ...cfg.tabs?.pulls },
        },
      };
    },
  },
];

export const CURRENT_CONFIG_VERSION = migrations.length;

/**
 * Apply every migration step with version > `from`, in ascending order.
 * Returns a new config object; the input is never mutated.
 */
export function runMigrations(cfg, from = 0) {
  let result = { ...cfg };
  for (const step of migrations) {
    if (step.version > from) {
      result = step.migrate(result);
    }
  }
  return result;
}
