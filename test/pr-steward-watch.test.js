import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = join(fileURLToPath(new URL(".", import.meta.url)), "..", "plugins/pr-steward/skills/pr-steward");

const GH_STUB = `#!/bin/bash
case "$1 $2" in
  "pr view") echo '{"state":"OPEN","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","headRefOid":"abcdef1234567"}' ;;
  "pr checks") echo '[{"name":"unit-tests","bucket":"fail","description":"boom","link":"u"}]' ;;
  "api user") echo me ;;
esac
`;

function runWatch({ withGates, gatesViaEnv = false }) {
  const root = mkdtempSync(join(tmpdir(), "pr-steward-watch-"));
  try {
    const skill = join(root, "skill");
    cpSync(SKILL, skill, { recursive: true });
    rmSync(join(skill, "gates.txt"), { force: true });
    const gatesPath = gatesViaEnv ? join(root, "elsewhere-gates.txt") : join(skill, "gates.txt");
    if (withGates) writeFileSync(gatesPath, "unit-*\n");
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), GH_STUB);
    chmodSync(join(bin, "gh"), 0o755);
    const tmp = join(root, "tmp");
    const state = join(tmp, "pr-steward", "o-r-1");
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "seeded"), "");
    const deadline = Math.floor(Date.now() / 1000) + 4;
    return spawnSync(join(skill, "scripts/watch.sh"), ["o/r", "1", String(deadline), "1"], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, ...(gatesViaEnv ? { PR_STEWARD_GATES: gatesPath } : {}) },
      encoding: "utf-8",
      timeout: 15000,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("pr-steward watch.sh", () => {
  it("tags a failing check with no gates.txt as a real failure, without errors", () => {
    const r = runWatch({ withGates: false });
    assert.match(r.stdout, /CI FAIL unit-tests/);
    assert.equal(r.stderr, "");
  });

  it("tags a failing check matching a gates.txt glob as a gate", () => {
    const r = runWatch({ withGates: true });
    assert.match(r.stdout, /CI GATE unit-tests/);
  });

  it("reads the gate list from PR_STEWARD_GATES when set", () => {
    const r = runWatch({ withGates: true, gatesViaEnv: true });
    assert.match(r.stdout, /CI GATE unit-tests/);
  });
});
