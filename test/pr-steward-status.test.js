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

const CURL_STUB = `#!/bin/bash
echo "$CURL_OUT"
`;

const WIDE_RICH = ["--rich", "--width", "200"];

function runStatus({ checks = PASS, gates = "", merge = {}, threadNodes = [], rules, protection, policy, env = {}, curlOut, verdicts, args = WIDE_RICH } = {}) {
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
    writeFileSync(join(bin, "curl"), CURL_STUB);
    chmodSync(join(bin, "curl"), 0o755);
    const policyFile = join(root, "repo-policy.json");
    if (policy) writeFileSync(policyFile, JSON.stringify(policy));
    const verdictsFile = join(root, "ci-verdicts.tsv");
    if (verdicts) writeFileSync(verdictsFile, verdicts);
    const r = spawnSync(join(skill, "scripts/status.sh"), ["o/r", "1", ...args], {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        PR_STEWARD_POLICY: policyFile,
        PR_STEWARD_VERDICTS: verdictsFile,
        GH_CHECKS: checks,
        GH_THREADS: threads(...threadNodes),
        GH_AUTOMERGE: merge.automerge ?? "null",
        GH_MERGE_STATE: merge.state ?? "CLEAN",
        GH_MERGEABLE: merge.mergeable ?? "MERGEABLE",
        GH_DRAFT: String(merge.draft ?? false),
        GH_DECISION: merge.decision ?? "APPROVED",
        BUILDKITE_API_TOKEN: "",
        CURL_OUT: curlOut ?? "",
        ...env,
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
    assert.match(r.stdout, /Waiting on you: approval; promote from draft\s+│/);
    assert.equal(r.stderr, "");
  });

  it("shows the auto-merge state as a neutral row that never blocks", () => {
    assert.match(runStatus({ merge: { automerge: ON } }).stdout, /│ Auto-merge\s+│ --\s+│ on/);
    const off = runStatus();
    assert.match(off.stdout, /│ Auto-merge\s+│ --\s+│ off/);
    assert.match(off.stdout, /GOOD TO GO/);
    assert.doesNotMatch(off.stdout, /enable auto-merge/);
  });

  const WIDE = new Set([0x2705, 0x274c, 0x23f3, 0x2728]);
  const cells = (line) => [...line].reduce((n, ch) => n + (ch.codePointAt(0) >= 0x1f000 || WIDE.has(ch.codePointAt(0)) ? 2 : 1), 0);

  it("draws the table and the banner with every row the same display width", () => {
    const r = runStatus({ merge: { decision: "REVIEW_REQUIRED", draft: true } });
    const [table, banner] = r.stdout.split("\n\n");
    for (const block of [table, banner]) {
      const widths = block
        .split("\n")
        .filter((l) => /^[│╭├╰✨]/.test(l))
        .map(cells);
      assert.ok(widths.length > 5);
      assert.equal(new Set(widths).size, 1, `row widths differ: ${widths}`);
    }
  });

  describe("width", () => {
    const BUILD_A = "https://buildkite.com/my-org/my-pipeline/builds/42";
    const BUILD_B = "https://buildkite.com/my-org/other-pipeline/builds/7";
    const DESC = "Build #42 failed (1 minute)";
    const LONG_A = "buildkite/platform-orchestrator-unit-tests-with-a-very-long-suffix";
    const LONG_B = "buildkite/another-extremely-long-check-name-for-integration-suites";
    const now = Math.floor(Date.now() / 1000);
    const failingWorstCase = () => ({
      checks: JSON.stringify([
        { name: LONG_A, bucket: "fail", link: BUILD_A, description: DESC },
        { name: LONG_B, bucket: "fail", link: BUILD_B, description: DESC },
        { name: "slow-job", bucket: "pending" },
      ]),
      verdicts:
        `${BUILD_A}\tflaky\t${DESC}\t${now}\trunner lost connection to the agent while uploading the artifact bundle\n` +
        `${BUILD_B}\treal\t${DESC}\t${now}\tthe render snapshot test fails because the new column is missing from the serializer output\n`,
      merge: { decision: "REVIEW_REQUIRED", draft: true, state: "BEHIND" },
      rules: STRICT,
      threadNodes: [thread({ login: "review-bot[bot]", type: "Bot", body: "Major: x" }), thread({ body: "human" })],
      env: { BUILDKITE_API_TOKEN: "t" },
      curlOut: JSON.stringify({ jobs: [{ type: "script", state: "waiting", name: "render-all-the-things-in-the-preview-environment" }] }),
    });
    const goodToGoWorstCase = () => ({
      checks: JSON.stringify([
        { name: "a", bucket: "pass" },
        { name: "merge-requirements", bucket: "fail" },
      ]),
      gates: "merge-*\n",
      merge: { decision: "REVIEW_REQUIRED", draft: true, state: "BEHIND" },
      rules: STRICT,
    });
    const cases = { "failing PR": failingWorstCase, "good to go PR": goodToGoWorstCase };

    for (const [name, build] of Object.entries(cases)) {
      for (const [label, args, limit] of [
        ["no flags (how the steward calls it)", [], 80],
        ["--plain", ["--plain"], 80],
        ["--width 80", ["--width", "80"], 80],
        ["--rich --width 80", ["--rich", "--width", "80"], 80],
        ["--plain --width 64", ["--plain", "--width", "64"], 64],
      ]) {
        it(`keeps every line of the ${name} within ${limit} columns with ${label}`, () => {
          const r = runStatus({ ...build(), args });
          const over = r.stdout.split("\n").filter((l) => cells(l) > limit);
          assert.deepEqual(over, [], `lines wider than ${limit}`);
        });
      }
    }

    it("honours PR_STEWARD_WIDTH when no --width is given", () => {
      const r = runStatus({ ...failingWorstCase(), args: [], env: { ...failingWorstCase().env, PR_STEWARD_WIDTH: "70" } });
      const widest = Math.max(...r.stdout.split("\n").map(cells));
      assert.ok(widest <= 70 && widest > 60, `widest line is ${widest}`);
    });

    it("prints the box table with emoji marks by default when piped, with a bare URL", () => {
      const r = runStatus({ ...failingWorstCase(), args: [] });
      assert.match(r.stdout, /│ CI\s+│ ❌/);
      assert.match(r.stdout, /│ Approval\s+│ 👀/);
      assert.doesNotMatch(r.stdout, /\x1b/);
      assert.ok(r.stdout.includes(BUILD_B));
    });

    it("prints ASCII borders and marks with --plain", () => {
      const r = runStatus({ ...failingWorstCase(), args: ["--plain"] });
      assert.match(r.stdout, /^[\x20-\x7e\n]*$/, "non-ASCII or control characters in plain output");
      assert.match(r.stdout, /\| CI\s+\| FIX\s+\|/);
      assert.match(r.stdout, /\| Approval\s+\| YOU\s+\|/);
      assert.ok(r.stdout.includes(BUILD_B));
    });

    it("keeps the plain table's rows the same width and loses no text to wrapping", () => {
      const r = runStatus({ ...failingWorstCase(), args: ["--plain", "--width", "80"] });
      const rows = r.stdout.split("\n").filter((l) => /^[|+]/.test(l));
      assert.ok(rows.length > 8);
      assert.equal(new Set(rows.map((l) => l.length)).size, 1, `row widths differ: ${rows.map((l) => l.length)}`);
      const flat = r.stdout.replace(/[|\s]/g, "");
      assert.ok(flat.includes(`${LONG_A},${LONG_B}`), "failing check names were truncated or reordered");
    });

    it("draws the rich table and banner at the same width when wrapped", () => {
      for (const build of [failingWorstCase, goodToGoWorstCase]) {
        const r = runStatus({ ...build(), args: ["--rich", "--width", "80"] });
        for (const block of r.stdout.split("\n\n")) {
          const widths = block
            .split("\n")
            .filter((l) => /^[│╭├╰✨]/.test(l))
            .map(cells);
          if (widths.length > 3) assert.equal(new Set(widths).size, 1, `row widths differ: ${widths}`);
        }
      }
    });
  });

  it("marks rows with ok, pending, fix and look marks", () => {
    const checks = JSON.stringify([{ name: "b", bucket: "pending" }]);
    const r = runStatus({ checks, merge: { decision: "REVIEW_REQUIRED" } });
    assert.match(r.stdout, /│ CI\s+│ ⏳/);
    assert.match(r.stdout, /│ Approval\s+│ 👀/);
    assert.match(r.stdout, /│ Up to date\s+│ ✅/);
    assert.match(runStatus({ checks: '[{"name":"u","bucket":"fail"}]' }).stdout, /│ CI\s+│ ❌/);
  });

  it("counts passing, running and failing checks and names the failures", () => {
    const checks = JSON.stringify([
      { name: "a", bucket: "pass" },
      { name: "b", bucket: "pending" },
      { name: "unit", bucket: "fail" },
    ]);
    const r = runStatus({ checks });
    assert.match(r.stdout, /│ CI\s+│ ❌\s+│ 1 passing, 1 running, 1 failing: unit/);
    assert.match(r.stdout, /Left to do\s+fix 1 failing check\(s\); wait for 1 running check\(s\)/);
    assert.doesNotMatch(r.stdout, /GOOD TO GO/);
  });

  describe("manual retry", () => {
    const BUILD = "https://buildkite.com/my-org/my-pipeline/builds/42";
    const DESC = "Build #42 failed (1 minute)";
    const failed = (name, link, description = DESC) => JSON.stringify([{ name, bucket: "fail", link, description }]);
    const now = () => Math.floor(Date.now() / 1000);
    const verdict = (v, { url = BUILD, desc = DESC, at = now(), reason = "runner lost" } = {}) =>
      `${url}\t${v}\t${desc}\t${at}\t${reason}\n`;
    const checks = failed("buildkite/my-pipeline", BUILD);

    it("asks for a manual retry with the link and reason when the steward judged the build flaky", () => {
      const r = runStatus({ checks, verdicts: verdict("flaky") });
      assert.match(r.stdout, new RegExp(`Needs manual retry\\s+${BUILD}`));
      assert.match(r.stdout, /build #42 looks flaky: runner lost/);
      assert.match(r.stdout, /read-only Buildkite access and can't retry/);
      assert.match(r.stdout, /"Retry failures"/);
      assert.match(r.stdout, /BUILDKITE_API_TOKEN/);
    });

    it("shows a real failure as being fixed, with no retry request", () => {
      const r = runStatus({ checks, verdicts: verdict("real", { reason: "render test fails" }) });
      assert.doesNotMatch(r.stdout, /Needs manual retry/);
      assert.match(r.stdout, new RegExp(`Failing build\\s+${BUILD}\\s+real failure, steward is fixing it: render test fails`));
    });

    it("makes no claim about a failure the steward hasn't analysed yet", () => {
      const r = runStatus({ checks });
      assert.doesNotMatch(r.stdout, /Needs manual retry/);
      assert.match(r.stdout, new RegExp(`Failing build\\s+${BUILD}\\s+not analysed yet`));
    });

    it("ignores a verdict once the build fails again with a different description", () => {
      const r = runStatus({ checks: failed("buildkite/my-pipeline", BUILD, "Build #42 failed (3 minutes)"), verdicts: verdict("flaky") });
      assert.doesNotMatch(r.stdout, /Needs manual retry/);
      assert.match(r.stdout, /not analysed yet/);
    });

    it("ignores a verdict older than 24 hours", () => {
      const r = runStatus({ checks, verdicts: verdict("flaky", { at: now() - 90000 }) });
      assert.doesNotMatch(r.stdout, /Needs manual retry/);
      assert.match(r.stdout, /not analysed yet/);
    });

    it("uses the latest verdict for a build", () => {
      const r = runStatus({ checks, verdicts: verdict("flaky", { at: now() - 60 }) + verdict("real") });
      assert.doesNotMatch(r.stdout, /Needs manual retry/);
      assert.match(r.stdout, /real failure/);
    });

    it("lists a build once when several failing checks share it", () => {
      const shared = JSON.stringify([
        { name: "a", bucket: "fail", link: BUILD, description: DESC },
        { name: "b", bucket: "fail", link: BUILD, description: DESC },
      ]);
      const r = runStatus({ checks: shared, verdicts: verdict("flaky") });
      assert.equal(r.stdout.split(BUILD).length - 1, 1);
    });

    it("says nothing about a failure outside Buildkite", () => {
      const r = runStatus({ checks: failed("lint", "https://github.com/o/r/actions/runs/1/job/2") });
      assert.doesNotMatch(r.stdout, /Needs manual retry|Failing build/);
    });

    it("says nothing when nothing failed", () => {
      assert.doesNotMatch(runStatus().stdout, /Needs manual retry|Failing build/);
    });

    it("names jobs stuck in waiting for a flaky build when an API token is set", () => {
      const jobs = JSON.stringify({
        jobs: [
          { type: "script", state: "failed", name: "render-test" },
          { type: "script", state: "waiting", name: "render" },
          { type: "script", state: "waiting_failed", step_key: "deploy-preview" },
          { type: "waiter", state: "passed" },
        ],
      });
      const r = runStatus({ checks, verdicts: verdict("flaky"), env: { BUILDKITE_API_TOKEN: "t" }, curlOut: jobs });
      assert.match(r.stdout, /Stuck in waiting\s+build #42: render, deploy-preview/);
      assert.doesNotMatch(r.stdout, /BUILDKITE_API_TOKEN/);
    });
  });

  describe("record-verdict.sh", () => {
    const BUILD = "https://buildkite.com/my-org/my-pipeline/builds/42";
    const DESC = "Build #42 failed (1 minute)";
    const CHECKS = JSON.stringify([{ name: "buildkite/my-pipeline", bucket: "fail", link: BUILD, description: DESC }]);

    function runRecord(args, { existing = "" } = {}) {
      const root = mkdtempSync(join(tmpdir(), "pr-steward-record-"));
      try {
        const bin = join(root, "bin");
        mkdirSync(bin);
        writeFileSync(join(bin, "gh"), GH_STUB);
        chmodSync(join(bin, "gh"), 0o755);
        const file = join(root, "ci-verdicts.tsv");
        if (existing) writeFileSync(file, existing);
        const r = spawnSync(join(SKILL, "scripts/record-verdict.sh"), args, {
          env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PR_STEWARD_VERDICTS: file, GH_CHECKS: CHECKS },
          encoding: "utf-8",
          timeout: 15000,
        });
        let contents = "";
        try {
          contents = readFileSync(file, "utf-8");
        } catch {}
        return { ...r, contents };
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }

    it("records the verdict with the check's description as the fingerprint", () => {
      const r = runRecord(["o/r", "1", BUILD, "flaky", "runner", "lost"]);
      assert.equal(r.status, 0);
      const [url, verdict, desc, at, reason] = r.contents.trim().split("\t");
      assert.deepEqual([url, verdict, desc, reason], [BUILD, "flaky", DESC, "runner lost"]);
      assert.ok(Math.abs(Number(at) - Date.now() / 1000) < 60);
    });

    it("drops entries older than 24 hours when it writes", () => {
      const old = `https://buildkite.com/x/y/builds/1\tflaky\td\t${Math.floor(Date.now() / 1000) - 90000}\told\n`;
      const fresh = `https://buildkite.com/x/y/builds/2\treal\td\t${Math.floor(Date.now() / 1000) - 60}\tfresh\n`;
      const r = runRecord(["o/r", "1", BUILD, "real", "why"], { existing: old + fresh });
      assert.doesNotMatch(r.contents, /builds\/1\t/);
      assert.match(r.contents, /builds\/2\t/);
      assert.match(r.contents, /builds\/42\t/);
    });

    it("prunes expired entries on request", () => {
      const old = `https://buildkite.com/x/y/builds/1\tflaky\td\t${Math.floor(Date.now() / 1000) - 90000}\told\n`;
      const r = runRecord(["prune"], { existing: old });
      assert.equal(r.status, 0);
      assert.equal(r.contents, "");
    });

    it("rejects an unknown verdict and a build no check links to", () => {
      assert.notEqual(runRecord(["o/r", "1", BUILD, "maybe"]).status, 0);
      const other = runRecord(["o/r", "1", "https://buildkite.com/x/y/builds/9", "flaky"]);
      assert.notEqual(other.status, 0);
      assert.equal(other.contents, "");
    });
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

  it("gives the steward an update to do when auto-merge is on and the repo requires an up-to-date branch", () => {
    const r = runStatus({ merge: { state: "BEHIND", automerge: ON }, rules: STRICT });
    assert.match(r.stdout, /required by repo, branch is BEHIND/);
    assert.match(r.stdout, /│ Up to date\s+│ ❌/);
    assert.match(r.stdout, /update branch from base/);
    assert.doesNotMatch(r.stdout, /GOOD TO GO/);
    assert.equal(r.cached["o/r@main"].requireUpToDate, true);
  });

  it("leaves a required-but-behind branch to the author while auto-merge is off", () => {
    const r = runStatus({ merge: { state: "BEHIND" }, rules: STRICT });
    assert.match(r.stdout, /│ Up to date\s+│ 👀/);
    assert.doesNotMatch(r.stdout, /update branch from base/);
    assert.match(r.stdout, /GOOD TO GO/);
    assert.match(r.stdout, /steward updates it once auto-merge is on/);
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
    assert.match(r.stdout, /│ Bot threads\s+│ ❌\s+│ 1 Blocker\/Major, 1 unlabeled, 1 Minor/);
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
    assert.match(r.stdout, /│ Human threads\s+│ 👀\s+│ 1 open \(counted through approval\)/);
    assert.match(r.stdout, /changes requested by a reviewer/);
    assert.doesNotMatch(r.stdout, /GOOD TO GO/);
  });
});
