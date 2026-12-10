import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = join(fileURLToPath(new URL(".", import.meta.url)), "..", "plugins/agent-triage/skills/pr-steward");

const GH_STUB = `#!/bin/bash
case "$1 $2" in
  "pr view") jq -nc --arg ms "\${GH_MERGE_STATE:-CLEAN}" --argjson am "\${GH_AUTOMERGE:-null}" '{state:"OPEN",mergeable:"MERGEABLE",mergeStateStatus:$ms,headRefOid:"abcdef1234567",autoMergeRequest:$am}' ;;
  "pr checks")
    [ -n "$GH_CHECKS" ] && echo "$GH_CHECKS"
    exit "\${GH_CHECKS_EXIT:-0}" ;;
  "api user") echo me ;;
esac
`;

const FAILING = '[{"name":"unit-tests","bucket":"fail","description":"boom","link":"u"}]';

function runWatch({ withGates = false, gatesViaEnv = false, gatesViaArg = false, checks = FAILING, checksExit = 0, autoMerge = null, priorAutoMerge = null, mergeState = "CLEAN" }) {
  const root = mkdtempSync(join(tmpdir(), "pr-steward-watch-"));
  try {
    const skill = join(root, "skill");
    cpSync(SKILL, skill, { recursive: true });
    rmSync(join(skill, "gates.txt"), { force: true });
    const gatesPath = gatesViaEnv || gatesViaArg ? join(root, "elsewhere-gates.txt") : join(skill, "gates.txt");
    if (withGates) writeFileSync(gatesPath, "unit-*\n");
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), GH_STUB);
    chmodSync(join(bin, "gh"), 0o755);
    const tmp = join(root, "tmp");
    const state = join(tmp, "pr-steward", "o-r-1");
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, "seeded"), "");
    if (priorAutoMerge) writeFileSync(join(state, "automerge"), `${priorAutoMerge}\n`);
    const deadline = Math.floor(Date.now() / 1000) + 4;
    return spawnSync(join(skill, "scripts/watch.sh"), ["o/r", "1", String(deadline), "1", ...(gatesViaArg ? [gatesPath] : [])], {
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: tmp, GH_CHECKS: checks, GH_CHECKS_EXIT: String(checksExit), GH_MERGE_STATE: mergeState, GH_AUTOMERGE: autoMerge ?? "null", ...(gatesViaEnv ? { PR_STEWARD_GATES: gatesPath } : {}) },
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

  it("reads the gate list from the fifth argument, which wins over PR_STEWARD_GATES", () => {
    const r = runWatch({ withGates: true, gatesViaArg: true });
    assert.match(r.stdout, /CI GATE unit-tests/);
  });

  it("settles with the failing check names when gh exits non-zero because of failures", () => {
    const r = runWatch({ withGates: false, checksExit: 1 });
    assert.match(r.stdout, /CI_SETTLED no checks pending; failing: unit-tests/);
  });

  it("does not settle while a check is still pending, even when gh exits 8", () => {
    const pending = '[{"name":"unit-tests","bucket":"fail","description":"boom","link":"u"},{"name":"lint","bucket":"pending","description":"","link":""}]';
    const r = runWatch({ withGates: false, checks: pending, checksExit: 8 });
    assert.doesNotMatch(r.stdout, /CI_SETTLED/);
  });

  it("does not settle when the new commit has no checks yet", () => {
    const r = runWatch({ withGates: false, checks: "", checksExit: 1 });
    assert.doesNotMatch(r.stdout, /CI_SETTLED/);
  });

  it("settles green when every check has passed", () => {
    const r = runWatch({ withGates: false, checks: '[{"name":"unit-tests","bucket":"pass"}]' });
    assert.match(r.stdout, /CI_SETTLED no checks pending; failing: none/);
  });

  const ON = '{"enabledBy":{"login":"me"}}';

  it("emits AUTOMERGE when auto-merge turns on after the watch started", () => {
    const r = runWatch({ autoMerge: ON, priorAutoMerge: "off", mergeState: "BEHIND" });
    assert.match(r.stdout, /AUTOMERGE auto-merge was enabled \(MERGEABLE\/BEHIND\)/);
  });

  it("stays quiet about auto-merge that was already on when the watch started", () => {
    const r = runWatch({ autoMerge: ON, priorAutoMerge: "on" });
    assert.doesNotMatch(r.stdout, /AUTOMERGE/);
  });

  it("stays quiet when auto-merge is off", () => {
    const r = runWatch({ priorAutoMerge: "off" });
    assert.doesNotMatch(r.stdout, /AUTOMERGE/);
  });
});
