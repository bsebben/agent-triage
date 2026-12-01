// src/skills.js
//
// Skills that actions depend on, shipped as plugins from this repo's own marketplace.
// Status uses `claude plugin list --json` because Claude Code's state files aren't a documented interface.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MARKETPLACE = "agent-triage";
const DEFAULT_SOURCE = "bsebben/agent-triage";

// AGENT_TRIAGE_MARKETPLACE_SOURCE points at a local checkout when testing unpublished changes.
export function marketplaceSource() {
  return process.env.AGENT_TRIAGE_MARKETPLACE_SOURCE || DEFAULT_SOURCE;
}

export const SKILLS = [
  {
    id: "pr-steward",
    name: "PR steward",
    description:
      "Watches one of your open PRs and handles CI failures, review findings and merge conflicts, then keeps monitoring. It never merges and never marks a PR ready for review.",
    plugin: "agent-triage",
    marketplace: MARKETPLACE,
    invoke: "/agent-triage:pr-steward",
  },
];

function findSkill(id) {
  const skill = SKILLS.find((s) => s.id === id);
  if (!skill) throw new Error(`Unknown skill: ${id}`);
  return skill;
}

function run(args, execFileFn) {
  const exec = execFileFn ? promisify(execFileFn) : execFileAsync;
  return exec("claude", args, { timeout: 60_000 });
}

export function manualCommands(id, source = marketplaceSource()) {
  const skill = findSkill(id);
  return [
    `claude plugin marketplace add ${source}`,
    `claude plugin install ${skill.plugin}@${skill.marketplace}`,
  ];
}

// Any failure reads as not installed: "can't confirm" and "missing" call for the same UI.
export async function status(id, { execFileFn } = {}) {
  const skill = findSkill(id);
  try {
    const { stdout } = await run(["plugin", "list", "--json"], execFileFn);
    const plugins = JSON.parse(stdout);
    const wanted = `${skill.plugin}@${skill.marketplace}`;
    return Array.isArray(plugins) && plugins.some((p) => p.id === wanted && p.enabled);
  } catch {
    return false;
  }
}

export async function install(id, { execFileFn, source = marketplaceSource() } = {}) {
  const skill = findSkill(id);
  const commands = manualCommands(id, source);
  try {
    try {
      await run(["plugin", "marketplace", "add", source], execFileFn);
    } catch (err) {
      // Re-adding an existing marketplace must not block the install.
      if (!/already/i.test(`${err.message} ${err.stderr || ""}`)) throw err;
    }
    const pluginId = `${skill.plugin}@${skill.marketplace}`;
    await run(["plugin", "install", pluginId], execFileFn);
    // Installing a plugin that was previously disabled leaves it disabled.
    if (!(await status(id, { execFileFn }))) {
      const enableCommand = `claude plugin enable ${pluginId}`;
      try {
        await run(["plugin", "enable", pluginId], execFileFn);
      } catch (err) {
        return {
          ok: false,
          error: `Installed, but it could not be enabled: ${err.stderr?.trim() || err.message}`,
          manualCommands: [...commands, enableCommand],
        };
      }
    }
    return { ok: true, manualCommands: commands };
  } catch (err) {
    return { ok: false, error: err.stderr?.trim() || err.message, manualCommands: commands };
  }
}
