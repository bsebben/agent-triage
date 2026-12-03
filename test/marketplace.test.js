import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf-8"));

const marketplace = readJson(".claude-plugin/marketplace.json");

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

describe("marketplace manifest", () => {
  it("names the marketplace and its owner", () => {
    assert.equal(marketplace.name, "agent-triage");
    assert.ok(marketplace.owner?.name);
  });

  it("lists plugins whose source directory and manifest exist and agree on the name", () => {
    assert.ok(marketplace.plugins.length > 0);
    for (const entry of marketplace.plugins) {
      assert.ok(entry.source.startsWith("./"), `${entry.name}: source must be relative`);
      assert.ok(!entry.source.includes(".."), `${entry.name}: source must not contain ..`);
      const manifest = readJson(join(entry.source, ".claude-plugin/plugin.json"));
      assert.equal(manifest.name, entry.name);
    }
  });

  it("ships a SKILL.md per plugin whose frontmatter name matches its folder", () => {
    for (const entry of marketplace.plugins) {
      const skillsDir = join(ROOT, entry.source, "skills");
      assert.ok(existsSync(skillsDir), `${entry.name}: missing skills/`);
      for (const skill of readdirSync(skillsDir)) {
        const text = readFileSync(join(skillsDir, skill, "SKILL.md"), "utf-8");
        assert.match(text, new RegExp(`^---\\nname: ${skill}\\n`), `${skill}: frontmatter name`);
      }
    }
  });

  it("ships pr-discuss, pr-explain, pr-steward, ticket-sweep and triage-tasks in the agent-triage plugin", () => {
    const skills = readdirSync(join(ROOT, "plugins/agent-triage/skills")).sort();
    assert.deepEqual(skills, ["pr-discuss", "pr-explain", "pr-steward", "ticket-sweep", "triage-tasks"]);
    assert.ok(!existsSync(join(ROOT, "skills/triage-tasks.md")), "triage-tasks lives only in the plugin");
  });

  it("gives pr-explain every section of the review-starter briefing", () => {
    const text = readFileSync(join(ROOT, "plugins/agent-triage/skills/pr-explain/SKILL.md"), "utf-8");
    for (const section of ["What it does", "Why", "How", "Impact", "Description vs. code", "Evidence it works", "Open questions"]) {
      assert.ok(text.includes(section), `missing section: ${section}`);
    }
    assert.match(text, /walk .* through the files/i);
  });

  // The term list is private, so it comes from the environment instead of this public repo.
  it("contains none of the terms in AGENT_TRIAGE_BANNED_TERMS", { skip: !process.env.AGENT_TRIAGE_BANNED_TERMS }, () => {
    const banned = new RegExp(process.env.AGENT_TRIAGE_BANNED_TERMS, "i");
    const files = [
      join(ROOT, ".claude-plugin/marketplace.json"),
      ...marketplace.plugins.flatMap((e) => [...walk(join(ROOT, e.source))]),
    ];
    for (const f of files) {
      assert.doesNotMatch(readFileSync(f, "utf-8"), banned, f);
    }
  });
});
