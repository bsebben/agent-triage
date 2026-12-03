// src/skills.js
//
// Skills that actions depend on, shipped as plugins from this repo's own marketplace.
// Status uses `claude plugin list --json` because Claude Code's state files aren't a documented interface.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MARKETPLACE = "agent-triage";
const DEFAULT_SOURCE = "bsebben/agent-triage";

// AGENT_TRIAGE_MARKETPLACE_SOURCE points at a local checkout when testing unpublished changes.
export function marketplaceSource() {
  return process.env.AGENT_TRIAGE_MARKETPLACE_SOURCE || DEFAULT_SOURCE;
}

export const PLUGIN_NAME = "Agent Triage";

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
  {
    id: "pr-explain",
    name: "PR explain",
    description:
      "Explains a PR as a starting point for a review: what it does, why, how, its impact, whether the description matches the code, and the evidence it works.",
    plugin: "agent-triage",
    marketplace: MARKETPLACE,
    invoke: "/agent-triage:pr-explain",
  },
  {
    id: "pr-discuss",
    name: "PR discuss",
    description:
      "Gives a quick status on a PR (state, CI, reviews, recent activity, your role), then talks it through with you without changing anything.",
    plugin: "agent-triage",
    marketplace: MARKETPLACE,
    invoke: "/agent-triage:pr-discuss",
  },
  {
    id: "ticket-sweep",
    name: "Ticket sweep",
    description:
      "Compares your open Jira tickets with your GitHub PRs, lists the ones whose status is out of step, and moves the ones you approve. It never changes a PR.",
    plugin: "agent-triage",
    marketplace: MARKETPLACE,
    invoke: "/agent-triage:ticket-sweep",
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

export function updateCommands(id) {
  const skill = findSkill(id);
  return [
    `claude plugin marketplace update ${skill.marketplace}`,
    `claude plugin update ${skill.plugin}@${skill.marketplace}`,
  ];
}

// "installed" | "outdated" | "missing". Any failure reads as missing: "can't confirm" and "missing" call for the same UI.
// "outdated" means the plugin is enabled but its cached copy predates this skill: Claude Code caches plugins per
// commit and never refreshes them on its own, and re-running install doesn't pull a newer commit.
export async function status(id, opts) {
  return (await describe(id, opts)).state;
}

const brief = ({ id, name, description }) => ({ id, name, description });

// `adds` is what installing or updating brings in: every registered skill of the plugin that
// the cached copy lacks, or all of them when the plugin isn't installed.
export async function describe(id, { execFileFn } = {}) {
  const skill = findSkill(id);
  const siblings = SKILLS.filter((s) => s.plugin === skill.plugin && s.marketplace === skill.marketplace);
  const missing = { state: "missing", adds: siblings.map(brief) };
  try {
    const { stdout } = await run(["plugin", "list", "--json"], execFileFn);
    const plugins = JSON.parse(stdout);
    const wanted = `${skill.plugin}@${skill.marketplace}`;
    const plugin = Array.isArray(plugins) && plugins.find((p) => p.id === wanted && p.enabled);
    if (!plugin) return missing;
    const shipped = (s) => !plugin.installPath || existsSync(join(plugin.installPath, "skills", s.id, "SKILL.md"));
    if (!shipped(skill)) return { state: "outdated", adds: siblings.filter((s) => !shipped(s)).map(brief) };
    return { state: "installed", adds: [] };
  } catch {
    return missing;
  }
}

async function update(skill, execFileFn) {
  const commands = updateCommands(skill.id);
  try {
    await run(["plugin", "marketplace", "update", skill.marketplace], execFileFn);
    await run(["plugin", "update", `${skill.plugin}@${skill.marketplace}`], execFileFn);
  } catch (err) {
    return { ok: false, error: err.stderr?.trim() || err.message, manualCommands: commands };
  }
  if ((await status(skill.id, { execFileFn })) !== "installed") {
    return {
      ok: false,
      error: `Updated, but the installed ${skill.plugin} plugin still doesn't include the ${skill.name} skill.`,
      manualCommands: commands,
    };
  }
  return { ok: true, manualCommands: commands };
}

export async function install(id, { execFileFn, source = marketplaceSource() } = {}) {
  const skill = findSkill(id);
  if ((await status(id, { execFileFn })) === "outdated") return update(skill, execFileFn);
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
    if ((await status(id, { execFileFn })) === "missing") {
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
