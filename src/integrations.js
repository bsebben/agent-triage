// src/integrations.js
//
// Registry of consent-gated integrations: optional features that change state
// outside Agent Triage's own footprint (e.g. a global Claude Code hook) and so
// must never be enabled without an explicit user action. Status is always read
// live from the actual system state — never cached — so a partial failure or
// an external change to that state can't leave the UI showing something that
// isn't actually true.
//
// Each integration owns its own install/uninstall script, invoked with the
// same DI convention used by src/worktree.js/src/update-checker.js: pass
// execFileFn to swap in a test double, otherwise a real promisified execFile.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { loadRawConfig, writeConfigFile } from "./config.js";

const execFileAsync = promisify(execFile);
const __dirname = fileURLToPath(new URL(".", import.meta.url));
const PROJECT_ROOT = join(__dirname, "..");
const defaultConfigIO = { load: loadRawConfig, save: writeConfigFile };

export const INTEGRATIONS = [
  {
    id: "worktree-hook",
    name: "Worktree indicator hook",
    description:
      "Keeps the worktree pill accurate when an agent calls EnterWorktree/ExitWorktree in place, not just when a pane is opened directly at a worktree path.",
    warning:
      "Registers a global Claude Code hook in ~/.claude/settings.json — affects every Claude Code session on this machine, not just ones Agent Triage tracks.",
    installScript: "bin/install-worktree-hook.sh",
    uninstallScript: "bin/uninstall-worktree-hook.sh",
  },
  {
    id: "plugin-autoupdate",
    name: "Plugin auto-update",
    description:
      "Keeps the agent-triage plugin's skills (pr-steward, ticket-sweep and the rest) current. Claude Code caches an installed plugin at the commit it was installed from and doesn't refresh it otherwise.",
    warning:
      "Sets autoUpdate on the agent-triage marketplace in ~/.claude/settings.json. If the marketplace was added from a local checkout, Claude Code updates the plugin from whatever branch that checkout has open.",
    installScript: "bin/install-plugin-autoupdate.sh",
    uninstallScript: "bin/uninstall-plugin-autoupdate.sh",
  },
];

function findIntegration(id) {
  const integration = INTEGRATIONS.find((i) => i.id === id);
  if (!integration) throw new Error(`Unknown integration: ${id}`);
  return integration;
}

async function run(scriptPath, args, execFileFn) {
  const exec = execFileFn ? promisify(execFileFn) : execFileAsync;
  await exec(join(PROJECT_ROOT, scriptPath), args);
}

/** Whether the user has ever made an explicit decision (enable or dismiss)
 * about this integration. Drives the opt-in nudge: undecided means never
 * shown, regardless of how long the integration has existed or how many
 * versions the user has skipped — there's no version tracking to get wrong. */
export function isDecided(id, { configIO = defaultConfigIO } = {}) {
  findIntegration(id);
  const raw = configIO.load();
  return (raw.decidedIntegrations || []).includes(id);
}

function markDecided(id, configIO) {
  const raw = configIO.load();
  const decided = new Set(raw.decidedIntegrations || []);
  if (decided.has(id)) return;
  decided.add(id);
  configIO.save({ ...raw, decidedIntegrations: [...decided] });
}

/** Live status check — never cached. Returns false on any failure (missing
 * script, missing `jq`, not installed) rather than throwing, since "can't
 * confirm it's enabled" and "confirmed not enabled" both mean the same thing
 * to a caller deciding what to show. */
export async function status(id, { execFileFn } = {}) {
  const integration = findIntegration(id);
  try {
    await run(integration.installScript, ["--check"], execFileFn);
    return true;
  } catch {
    return false;
  }
}

export async function enable(id, { execFileFn, configIO = defaultConfigIO } = {}) {
  const integration = findIntegration(id);
  try {
    await run(integration.installScript, [], execFileFn);
    markDecided(id, configIO);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export async function disable(id, { execFileFn } = {}) {
  const integration = findIntegration(id);
  try {
    await run(integration.uninstallScript, [], execFileFn);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** Silences the opt-in nudge without touching the integration itself — the
 * user saw it and chose not to enable it, which is as much a decision as
 * enabling. */
export function dismiss(id, { configIO = defaultConfigIO } = {}) {
  findIntegration(id);
  markDecided(id, configIO);
  return { ok: true };
}
