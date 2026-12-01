// src/skills.js
//
// Registry of Claude Code skills that Agent Triage actions depend on, shipped
// as plugins from this repo's own marketplace (.claude-plugin/marketplace.json).
// An action declares `requires: "<id>"`; the client asks /api/skills whether
// that skill is installed and offers a one-click install if it isn't.
//
// Status is read live from `claude plugin list --json`, the documented
// interface, rather than from Claude Code's internal state files.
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
    plugin: "pr-steward",
    marketplace: MARKETPLACE,
    invoke: "/pr-steward:pr-steward",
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

/** Installed means listed and enabled. Any failure reads as not installed:
 * "can't confirm" and "confirmed missing" call for the same UI. */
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
    await run(["plugin", "install", `${skill.plugin}@${skill.marketplace}`], execFileFn);
    return { ok: true, manualCommands: commands };
  } catch (err) {
    return { ok: false, error: err.stderr?.trim() || err.message, manualCommands: commands };
  }
}
