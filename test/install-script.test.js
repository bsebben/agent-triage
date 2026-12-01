import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = join(fileURLToPath(new URL(".", import.meta.url)), "..", "bin");
const SKILLS_DIR = join(BIN, "..", "skills");

const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

function runInstall(setup) {
  const home = mkdtempSync(join(tmpdir(), "agent-triage-install-"));
  try {
    // An existing auto-start block skips the .zshrc edit, so only the skill-link step runs.
    writeFileSync(join(home, ".zshrc"), "# agent-triage auto-start\n");
    const commands = join(home, ".claude", "commands");
    mkdirSync(commands, { recursive: true });
    setup(commands);
    const result = spawnSync("bash", [join(BIN, "install.sh")], { env: { ...process.env, HOME: home }, encoding: "utf-8" });
    return { result, commands, cleanup: () => rmSync(home, { recursive: true, force: true }) };
  } catch (err) {
    rmSync(home, { recursive: true, force: true });
    throw err;
  }
}

describe("bin/install.sh skill links", () => {
  // install.sh writes link targets as "<repo>/bin/../skills/<name>", so test that form and the resolved one.
  for (const [label, target] of [
    ["as install.sh writes it", `${BIN}/../skills/triage-tasks.md`],
    ["as a resolved path", join(SKILLS_DIR, "triage-tasks.md")],
  ]) {
    it(`removes a dangling link to a skill that is no longer in skills/ (${label})`, () => {
      const { result, commands, cleanup } = runInstall((dir) => {
        symlinkSync(target, join(dir, "triage-tasks.md"));
      });
      try {
        assert.equal(result.status, 0, result.stderr);
        assert.ok(!isLink(join(commands, "triage-tasks.md")));
      } finally {
        cleanup();
      }
    });
  }

  it("leaves dangling links that point outside skills/ alone", () => {
    const { result, commands, cleanup } = runInstall((dir) => {
      symlinkSync("/nonexistent/elsewhere.md", join(dir, "elsewhere.md"));
    });
    try {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(readlinkSync(join(commands, "elsewhere.md")), "/nonexistent/elsewhere.md");
    } finally {
      cleanup();
    }
  });

  it("still links the skills that remain in skills/", () => {
    const { result, commands, cleanup } = runInstall(() => {});
    try {
      assert.equal(result.status, 0, result.stderr);
      assert.ok(existsSync(join(commands, "config-migration.md")));
    } finally {
      cleanup();
    }
  });
});
