import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = join(fileURLToPath(new URL(".", import.meta.url)), "..", "plugins/agent-triage/skills/pr-steward");

const GH_STUB = `#!/bin/bash
case "$1 $2" in
  "pr view") jq -nc --arg ms "\${GH_MERGE_STATE:-CLEAN}" --arg mg "\${GH_MERGEABLE:-MERGEABLE}" --argjson am "\${GH_AUTOMERGE:-null}" --argjson dr "\${GH_DRAFT:-false}" --arg rd "\${GH_DECISION:-APPROVED}" '{state:"OPEN",isDraft:$dr,mergeable:$mg,mergeStateStatus:$ms,autoMergeRequest:$am,reviewDecision:$rd,baseRefName:"main"}' ;;
  "pr checks") [ -n "$GH_CHECKS" ] && echo "$GH_CHECKS"; exit "\${GH_CHECKS_EXIT:-0}" ;;
  "api graphql") echo "$GH_THREADS" ;;
  *) case "$2" in
       repos/*/rules/branches/*) echo "\${GH_RULES:-[]}" ;;
       repos/*/branches/*/protection) [ -n "$GH_PROTECTION" ] && echo "$GH_PROTECTION" || exit 1 ;;
     esac ;;
esac
`;

const PASS = '[{"name":"unit","bucket":"pass"}]';

function thread({ resolved = false, login = "reviewer", type = "User", body = "x" }) {
  return { isResolved: resolved, comments: { nodes: [{ body, author: { login, __typename: type } }] } };
}

function threads(...nodes) {
  return JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes } } } } });
}

function runStatus({ checks = PASS, gates = "", merge = {}, threadNodes = [], rules, protection, policy } = {}) {
  const root = mkdtempSync(join(tmpdir(), "pr-steward-status-"));
  try {
    const skill = join(root, "skill");
    cpSync(SKILL, skill, { recursive: true });
    rmSync(join(skill, "gates.txt"), { force: true });
    if (gates) writeFileSync(join(skill, "gates.txt"), gates);
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "gh"), GH_STUB);
    chmodSync(join(bin, "gh"), 0o755);
    const policyFile = join(root, "repo-policy.json");
    if (policy) writeFileSync(policyFile, JSON.stringify(policy));
    const r = spawnSync(join(skill, "scripts/status.sh"), ["o/r", "1"], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        PR_STEWARD_POLICY: policyFile,
        GH_CHECKS: checks,
        GH_THREADS: threads(...threadNodes),
        GH_AUTOMERGE: merge.automerge ?? "null",
        GH_MERGE_STATE: merge.state ?? "CLEAN",
        GH_MERGEABLE: merge.mergeable ?? "MERGEABLE",
        GH_DRAFT: String(merge.draft ?? false),
        GH_DECISION: merge.decision ?? "APPROVED",
        ...(rules ? { GH_RULES: rules } : {}),
        ...(protection ? { GH_PROTECTION: protection } : {}),
      },
      encoding: "utf-8",
      timeout: 15000,
    });
    let cached = null;
    try {
      cached = JSON.parse(readFileSync(policyFile, "utf-8"));
    } catch {}
    return { ...r, cached };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const ON = '{"enabledBy":{"login":"me"}}';
const STRICT = '[{"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":true}}]';

describe("pr-steward status.sh", () => {
  it("prints GOOD TO GO when nothing is left, listing what waits on the human", () => {
    const r = runStatus({ merge: { decision: "REVIEW_REQUIRED", draft: true } });
    assert.match(r.stdout, /GOOD TO GO/);
    assert.match(r.stdout, /Waiting on you: approval; promote from draft; enable auto-merge/);
    assert.equal(r.stderr, "");
  });

  it("shows the auto-merge state", () => {
    assert.match(runStatus({ merge: { automerge: ON } }).stdout, /Auto-merge\s+on/);
    assert.match(runStatus().stdout, /Auto-merge\s+off/);
  });

  it("counts passing, running and failing checks and names the failures", () => {
    const checks = JSON.stringify([
      { name: "a", bucket: "pass" },
      { name: "b", bucket: "pending" },
      { name: "unit", bucket: "fail" },
    ]);
    const r = runStatus({ checks });
    assert.match(r.stdout, /CI\s+1 passing, 1 running, 1 failing: unit/);
    assert.match(r.stdout, /Left to do\s+fix 1 failing check\(s\); wait for 1 running check\(s\)/);
    assert.doesNotMatch(r.stdout, /GOOD TO GO/);
  });

  it("keeps listed gates out of failing and running, and still says good to go", () => {
    const checks = JSON.stringify([
      { name: "a", bucket: "pass" },
      { name: "merge-requirements", bucket: "fail" },
    ]);
    const r = runStatus({ checks, gates: "merge-*\n" });
    assert.match(r.stdout, /1 gate\(s\) waiting on review/);
    assert.match(r.stdout, /GOOD TO GO/);
    assert.match(r.stdout, /1 approval gate\(s\)/);
  });

  it("is not good to go while behind a repo that requires up to date", () => {
    const r = runStatus({ merge: { state: "BEHIND" }, rules: STRICT });
    assert.match(r.stdout, /required by repo, branch is BEHIND/);
    assert.match(r.stdout, /update branch from base/);
    assert.doesNotMatch(r.stdout, /GOOD TO GO/);
    assert.equal(r.cached["o/r@main"].requireUpToDate, true);
  });

  it("ignores being behind when the repo does not require up to date", () => {
    const r = runStatus({ merge: { state: "BEHIND" }, protection: "false", policy: { "o/r@main": { requireUpToDate: false, source: "ruleset", checkedAt: new Date().toISOString().slice(0, 10) } } });
    assert.match(r.stdout, /not required, branch is behind/);
    assert.match(r.stdout, /GOOD TO GO/);
  });

  it("flags a merge conflict regardless of policy", () => {
    const r = runStatus({ merge: { mergeable: "CONFLICTING", state: "DIRTY" } });
    assert.match(r.stdout, /CONFLICTS with base/);
    assert.match(r.stdout, /resolve merge conflict/);
  });

  it("blocks on Blocker and Major bot threads and unlabeled bot threads, not on Minor ones", () => {
    const nodes = [
      thread({ login: "review-bot[bot]", type: "Bot", body: "**Major**: null deref" }),
      thread({ login: "review-bot[bot]", type: "Bot", body: "something odd here" }),
      thread({ login: "review-bot[bot]", type: "Bot", body: "Minor: rename this" }),
    ];
    const r = runStatus({ threadNodes: nodes });
    assert.match(r.stdout, /1 Blocker\/Major bot, 1 unlabeled bot, 1 Minor bot/);
    assert.match(r.stdout, /address 1 Blocker\/Major bot thread/);
    assert.match(r.stdout, /classify 1 unlabeled bot thread/);
  });

  it("does not block on a Minor-only bot thread", () => {
    const r = runStatus({ threadNodes: [thread({ login: "review-bot[bot]", type: "Bot", body: "nit: spacing" })] });
    assert.match(r.stdout, /GOOD TO GO/);
  });

  it("does not count resolved bot threads", () => {
    const r = runStatus({ threadNodes: [thread({ resolved: true, login: "review-bot[bot]", type: "Bot", body: "Blocker" })] });
    assert.match(r.stdout, /GOOD TO GO/);
  });

  it("lets human threads affect the result only through the approval decision", () => {
    const open = [thread({ body: "please change this" })];
    assert.match(runStatus({ threadNodes: open }).stdout, /GOOD TO GO/);
    const r = runStatus({ threadNodes: open, merge: { decision: "CHANGES_REQUESTED" } });
    assert.match(r.stdout, /1 open human/);
    assert.match(r.stdout, /changes requested by a reviewer/);
    assert.doesNotMatch(r.stdout, /GOOD TO GO/);
  });
});
