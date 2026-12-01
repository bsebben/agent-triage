import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
  existsSync, lstatSync, readlinkSync, realpathSync, rmSync, symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");

// Each test runs a throwaway checkout copy against a throwaway $HOME so the real gates.txt is never touched.
let checkout;
let home;
let target;
let skillSrc;

const install = (...args) => spawnSync(join(checkout, "bin/install-pr-steward-skill.sh"), args, { env: { ...process.env, HOME: home }, encoding: "utf-8" });
const uninstall = () => spawnSync(join(checkout, "bin/uninstall-pr-steward-skill.sh"), [], { env: { ...process.env, HOME: home }, encoding: "utf-8" });

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "pr-steward-test-"));
  checkout = join(root, "checkout");
  home = join(root, "home");
  mkdirSync(join(checkout, "bin"), { recursive: true });
  mkdirSync(home, { recursive: true });
  for (const f of ["install-pr-steward-skill.sh", "uninstall-pr-steward-skill.sh"]) {
    const dest = join(checkout, "bin", f);
    cpSync(join(REPO_ROOT, "bin", f), dest);
    execFileSync("chmod", ["+x", dest]);
  }
  cpSync(join(REPO_ROOT, "skills/pr-steward"), join(checkout, "skills/pr-steward"), { recursive: true });
  rmSync(join(checkout, "skills/pr-steward/gates.txt"), { force: true });
  skillSrc = join(realpathSync(checkout), "skills/pr-steward");
  target = join(home, ".claude/skills/pr-steward");
});

afterEach(() => {
  rmSync(join(checkout, ".."), { recursive: true, force: true });
});

describe("pr-steward skill install", () => {
  it("creates a symlink to the repo skill and seeds gates.txt from the example", () => {
    const r = install();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readlinkSync(target), skillSrc);
    assert.equal(readFileSync(join(skillSrc, "gates.txt"), "utf-8"), readFileSync(join(skillSrc, "gates.example.txt"), "utf-8"));
    assert.equal(install("--check").status, 0);
  });

  it("backs up an existing real directory and carries its gates.txt over", () => {
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "gates.txt"), "my-gate-*\n");
    writeFileSync(join(target, "SKILL.md"), "old");
    const r = install();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(skillSrc, "gates.txt"), "utf-8"), "my-gate-*\n");
    assert.ok(lstatSync(target).isSymbolicLink());
    const backups = readdirSync(join(home, ".claude/skills")).filter((n) => n.startsWith("pr-steward.bak-"));
    assert.equal(backups.length, 1);
    assert.equal(readFileSync(join(home, ".claude/skills", backups[0], "SKILL.md"), "utf-8"), "old");
  });

  it("is idempotent and never overwrites an existing gates.txt", () => {
    install();
    writeFileSync(join(skillSrc, "gates.txt"), "keep-me\n");
    const r = install();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(skillSrc, "gates.txt"), "utf-8"), "keep-me\n");
    assert.equal(readdirSync(join(home, ".claude/skills")).filter((n) => n.includes(".bak-")).length, 0);
  });

  it("uninstall removes only the symlink and keeps gates.txt", () => {
    install();
    writeFileSync(join(skillSrc, "gates.txt"), "keep-me\n");
    const r = uninstall();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(target), false);
    assert.equal(readFileSync(join(skillSrc, "gates.txt"), "utf-8"), "keep-me\n");
    assert.equal(install("--check").status, 1);
  });

  it("--check reports not installed for a real directory or a symlink to another checkout", () => {
    mkdirSync(target, { recursive: true });
    assert.equal(install("--check").status, 1);
    rmSync(target, { recursive: true });
    mkdirSync(join(home, ".claude/skills"), { recursive: true });
    execFileSync("ln", ["-s", join(tmpdir(), "somewhere-else"), target]);
    assert.equal(install("--check").status, 1);
  });

  it("recognizes its own install when the checkout is reached through a symlinked path", () => {
    const alias = join(checkout, "..", "alias");
    symlinkSync(checkout, alias);
    const viaAlias = spawnSync(join(alias, "bin/install-pr-steward-skill.sh"), [], { env: { ...process.env, HOME: home }, encoding: "utf-8" });
    assert.equal(viaAlias.status, 0, viaAlias.stderr);
    assert.equal(install("--check").status, 0);
  });

  it("refuses to replace a symlink that points at another checkout", () => {
    mkdirSync(join(home, ".claude/skills"), { recursive: true });
    execFileSync("ln", ["-s", join(tmpdir(), "somewhere-else"), target]);
    const r = install();
    assert.notEqual(r.status, 0);
    assert.equal(readlinkSync(target), join(tmpdir(), "somewhere-else"));
  });
});
