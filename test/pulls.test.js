// test/pulls.test.js
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  prStatus,
  isMergeable,
  parseDeployments,
  parseDeployLinks,
  buildkiteUrlFromExecutionRef,
  capMergedGroups,
  resolveDeploy,
  isTerminalDeploy,
  isTrunkQueueCheck,
  trunkQueueState,
  settlePollResults,
  settleReviewResults,
  splitReviewGroups,
  reviewRequestState,
  stackInfo,
  deployStateIsTracked,
  shouldShowDeployDots,
  collectSearchPages,
  mergeSearchNodes,
  mineQueries,
  RETRYABLE_ERROR,
  slaLevel,
  prSinceTimestamp,
  sortPrsByPriority,
  prPriority,
  isBotActor,
  summarizeReviewers,
  formatThreadCount,
  resolveViewerLogin,
  ciStatus,
  summarize,
} from "../src/tabs/pulls.js";

const fulfilled = (value) => ({ status: "fulfilled", value });
const rejected = (reason) => ({ status: "rejected", reason });

const trunkCheck = (status, conclusion) => ({
  name: "Trunk Merge Queue (main)",
  status,
  conclusion,
  checkSuite: { app: { slug: "trunk-io" } },
});

describe("prStatus", () => {
  it("returns 'draft' for a draft PR regardless of other state", () => {
    assert.equal(prStatus({ isDraft: true, isInMergeQueue: true, reviewDecision: "APPROVED" }), "draft");
  });

  it("returns 'queued' when the PR is in the merge queue", () => {
    assert.equal(prStatus({ isInMergeQueue: true }), "queued");
  });

  it("prefers 'queued' over 'approved' when both apply", () => {
    assert.equal(prStatus({ isInMergeQueue: true, reviewDecision: "APPROVED" }), "queued");
  });

  it("returns 'approved' when approved and not queued", () => {
    assert.equal(prStatus({ isInMergeQueue: false, reviewDecision: "APPROVED" }), "approved");
  });

  it("returns 'comments' when there are reviews but no approval", () => {
    assert.equal(prStatus({ reviewDecision: "REVIEW_REQUIRED", latestReviews: { totalCount: 1 } }), "comments");
  });

  it("returns 'open' when there are no reviews", () => {
    assert.equal(prStatus({ reviewDecision: "REVIEW_REQUIRED", latestReviews: { totalCount: 0 } }), "open");
  });

  it("returns 'open' when latestReviews is absent entirely", () => {
    assert.equal(prStatus({ reviewDecision: "REVIEW_REQUIRED" }), "open");
  });

  it("returns 'merged' when the PR has a mergedAt timestamp", () => {
    assert.equal(prStatus({ mergedAt: "2026-07-20T00:00:00Z", isDraft: true }), "merged");
  });

  it("returns 'merged' when the node is flagged merged", () => {
    assert.equal(prStatus({ merged: true }), "merged");
  });

  it("returns 'queued' when the Trunk merge-queue check is queued", () => {
    assert.equal(prStatus({ reviewDecision: "APPROVED" }, "queued"), "queued");
  });

  it("returns 'queue_failed' when the Trunk merge-queue check failed", () => {
    assert.equal(prStatus({ reviewDecision: "APPROVED" }, "failed"), "queue_failed");
  });

  it("prefers 'queued' over 'queue_failed' ordering (queued wins when native queue is set)", () => {
    assert.equal(prStatus({ isInMergeQueue: true }, "failed"), "queued");
  });
});

describe("slaLevel", () => {
  const NOW = new Date("2026-09-15T00:00:00Z").getTime();
  const daysAgo = (n) => new Date(NOW - n * 24 * 60 * 60 * 1000).toISOString();

  it("returns null when slaDays is not set", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(10) }, null, NOW), null);
  });

  it("returns null for draft PRs regardless of age", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(10), isDraft: true }, 5, NOW), null);
  });

  it("returns null under 50% of the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(2) }, 5, NOW), null);
  });

  it("returns 'yellow' at 50% of the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(2.5) }, 5, NOW), "yellow");
  });

  it("returns 'yellow' just under 75% of the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(3.7) }, 5, NOW), "yellow");
  });

  it("returns 'orange' at 75% of the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(3.75) }, 5, NOW), "orange");
  });

  it("returns 'orange' just under 100% of the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(4.9) }, 5, NOW), "orange");
  });

  it("returns 'red' at 100% of the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(5) }, 5, NOW), "red");
  });

  it("returns 'red' when well past the SLA", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(10) }, 5, NOW), "red");
  });

  it("treats an SLA of 0 as 'flag immediately' rather than disabled", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(1) }, 0, NOW), "red");
  });

  it("returns null for a merged PR regardless of age", () => {
    assert.equal(slaLevel({ createdAt: daysAgo(30), mergedAt: daysAgo(1) }, 5, NOW), null);
  });

  it("prefers readyForReviewAt over createdAt when present", () => {
    // Created 10 days ago (would be red on createdAt alone), but only marked
    // ready for review 1 day ago — should be under the SLA.
    const pr = { createdAt: daysAgo(10), readyForReviewAt: daysAgo(1) };
    assert.equal(slaLevel(pr, 5, NOW), null);
  });

  it("falls back to createdAt when readyForReviewAt is absent", () => {
    const pr = { createdAt: daysAgo(5), readyForReviewAt: null };
    assert.equal(slaLevel(pr, 5, NOW), "red");
  });
});

describe("sortPrsByPriority", () => {
  const pr = (name, priority, since) => ({ name, priority, createdAt: since });

  it("sorts by the priority function first", () => {
    const prs = [pr("b", 2, "2026-09-01"), pr("a", 1, "2026-09-01"), pr("c", 3, "2026-09-01")];
    const sorted = sortPrsByPriority(prs, (p) => p.priority);
    assert.deepEqual(sorted.map((p) => p.name), ["a", "b", "c"]);
  });

  it("breaks ties within the same priority by age, oldest first", () => {
    const prs = [
      pr("newer", 1, "2026-09-10"),
      pr("oldest", 1, "2026-09-01"),
      pr("middle", 1, "2026-09-05"),
    ];
    const sorted = sortPrsByPriority(prs, (p) => p.priority);
    assert.deepEqual(sorted.map((p) => p.name), ["oldest", "middle", "newer"]);
  });

  it("never lets an older PR in a lower-priority bucket jump ahead of a higher-priority one", () => {
    const prs = [
      { name: "high-priority-newer", priority: 1, createdAt: "2026-09-10" },
      { name: "low-priority-older", priority: 2, createdAt: "2026-09-01" },
    ];
    const sorted = sortPrsByPriority(prs, (p) => p.priority);
    assert.deepEqual(sorted.map((p) => p.name), ["high-priority-newer", "low-priority-older"]);
  });
});

describe("prPriority", () => {
  const pr = (name, fields) => ({ name, createdAt: "2026-09-01", ci: "passing", mergeable: false, ...fields });
  const order = (prs) => sortPrsByPriority(prs, prPriority).map((p) => p.name);

  it("ranks ready-to-merge PRs above every other bucket", () => {
    const prs = [
      pr("queue-failed", { status: "queue_failed" }),
      pr("approved", { status: "approved" }),
      pr("ready", { status: "open", mergeable: true, createdAt: "2026-09-10" }),
    ];
    assert.deepEqual(order(prs), ["ready", "queue-failed", "approved"]);
  });

  it("does not treat queued PRs as ready even when mergeable is set", () => {
    assert.notEqual(prPriority(pr("q", { status: "queued", mergeable: true })), prPriority(pr("r", { status: "open", mergeable: true })));
  });

  it("ranks drafts last even when their CI is failing", () => {
    const prs = [
      pr("draft-failing", { status: "draft", ci: "failing", createdAt: "2026-08-01" }),
      pr("open", { status: "open" }),
      pr("open-failing", { status: "open", ci: "failing" }),
    ];
    assert.deepEqual(order(prs), ["open-failing", "open", "draft-failing"]);
  });

  it("keeps open PRs directly above drafts", () => {
    const prs = [
      pr("draft", { status: "draft", createdAt: "2026-08-01" }),
      pr("open", { status: "open" }),
      pr("comments", { status: "comments" }),
    ];
    assert.deepEqual(order(prs), ["comments", "open", "draft"]);
  });

  it("orders each bucket oldest first", () => {
    const prs = [
      pr("draft-newer", { status: "draft", createdAt: "2026-09-10" }),
      pr("open-newer", { status: "open", createdAt: "2026-09-10" }),
      pr("draft-older", { status: "draft", createdAt: "2026-08-01" }),
      pr("open-older", { status: "open", createdAt: "2026-08-01" }),
    ];
    assert.deepEqual(order(prs), ["open-older", "open-newer", "draft-older", "draft-newer"]);
  });
});

describe("prSinceTimestamp", () => {
  it("prefers readyForReviewAt over createdAt", () => {
    const ts = prSinceTimestamp({ createdAt: "2026-09-01", readyForReviewAt: "2026-09-10" });
    assert.equal(ts, new Date("2026-09-10").getTime());
  });

  it("falls back to createdAt when readyForReviewAt is absent", () => {
    const ts = prSinceTimestamp({ createdAt: "2026-09-01", readyForReviewAt: null });
    assert.equal(ts, new Date("2026-09-01").getTime());
  });
});

describe("isTrunkQueueCheck", () => {
  it("matches a Trunk Merge Queue CheckRun by app slug and name", () => {
    assert.equal(isTrunkQueueCheck(trunkCheck("QUEUED", null)), true);
  });

  it("ignores non-trunk checks", () => {
    assert.equal(isTrunkQueueCheck({ name: "Trunk Merge Queue (main)", checkSuite: { app: { slug: "other" } } }), false);
    assert.equal(isTrunkQueueCheck({ name: "CI", checkSuite: { app: { slug: "trunk-io" } } }), false);
    assert.equal(isTrunkQueueCheck({ state: "SUCCESS" }), false);
    assert.equal(isTrunkQueueCheck(undefined), false);
  });
});

describe("trunkQueueState", () => {
  it("returns null when no Trunk check is present (not submitted)", () => {
    assert.equal(trunkQueueState([{ name: "CI", status: "COMPLETED", conclusion: "SUCCESS" }]), null);
    assert.equal(trunkQueueState([]), null);
  });

  it("returns 'queued' while the check is non-terminal", () => {
    assert.equal(trunkQueueState([trunkCheck("QUEUED", null)]), "queued");
    assert.equal(trunkQueueState([trunkCheck("IN_PROGRESS", null)]), "queued");
  });

  it("returns null on a successful (merged) Trunk check", () => {
    assert.equal(trunkQueueState([trunkCheck("COMPLETED", "SUCCESS")]), null);
  });

  it("returns 'failed' when the Trunk check completed with a non-success conclusion", () => {
    assert.equal(trunkQueueState([trunkCheck("COMPLETED", "FAILURE")]), "failed");
    assert.equal(trunkQueueState([trunkCheck("COMPLETED", "TIMED_OUT")]), "failed");
    assert.equal(trunkQueueState([trunkCheck("COMPLETED", "CANCELLED")]), "failed");
  });
});

describe("parseDeployments", () => {
  it("maps deploy-status API states to indicators per environment", () => {
    const deploy = parseDeployments([
      { environment: "production", state: "succeeded" },
      { environment: "staging", state: "deploying" },
      { environment: "demo", state: "failed" },
    ]);
    assert.deepEqual(deploy, { prod: "deployed", stage: "in_progress", demo: "errored" });
  });

  it("treats canceled and blocked as errored", () => {
    const canceled = parseDeployments([{ environment: "production", state: "canceled" }]);
    assert.equal(canceled.prod, "errored");
    const blocked = parseDeployments([{ environment: "staging", state: "blocked" }]);
    assert.equal(blocked.stage, "errored");
  });

  it("marks an unrecognized state as unknown", () => {
    const deploy = parseDeployments([{ environment: "production", state: "queued" }]);
    assert.equal(deploy.prod, "unknown");
  });

  it("defaults a missing environment to 'none'", () => {
    const deploy = parseDeployments([{ environment: "production", state: "succeeded" }]);
    assert.deepEqual(deploy, { prod: "deployed", stage: "none", demo: "none" });
  });

  it("ignores environments outside prod/staging/demo", () => {
    const deploy = parseDeployments([{ environment: "canary", state: "succeeded" }]);
    assert.deepEqual(deploy, { prod: "none", stage: "none", demo: "none" });
  });

  it("returns all 'none' for a missing or non-array deployments field", () => {
    assert.deepEqual(parseDeployments(undefined), { prod: "none", stage: "none", demo: "none" });
    assert.deepEqual(parseDeployments(null), { prod: "none", stage: "none", demo: "none" });
    assert.deepEqual(parseDeployments([]), { prod: "none", stage: "none", demo: "none" });
  });

  it("picks the most recent entry per environment when a retry follows a failure", () => {
    const deploy = parseDeployments([
      { environment: "production", state: "failed", started_at: "2026-08-12T10:00:00Z" },
      { environment: "production", state: "succeeded", started_at: "2026-08-12T10:05:00Z" },
    ]);
    assert.equal(deploy.prod, "deployed");
  });

  it("is not fooled by array order — an earlier-failed entry listed after a later success", () => {
    const deploy = parseDeployments([
      { environment: "production", state: "succeeded", started_at: "2026-08-12T10:05:00Z" },
      { environment: "production", state: "failed", started_at: "2026-08-12T10:00:00Z" },
    ]);
    assert.equal(deploy.prod, "deployed");
  });

  it("falls back to finished_at when started_at is absent", () => {
    const deploy = parseDeployments([
      { environment: "staging", state: "failed", finished_at: "2026-08-12T10:00:00Z" },
      { environment: "staging", state: "succeeded", finished_at: "2026-08-12T10:05:00Z" },
    ]);
    assert.equal(deploy.stage, "deployed");
  });

  it("tracks the most recent entry independently per environment", () => {
    const deploy = parseDeployments([
      { environment: "production", state: "failed", started_at: "2026-08-12T10:00:00Z" },
      { environment: "production", state: "succeeded", started_at: "2026-08-12T10:05:00Z" },
      { environment: "staging", state: "succeeded", started_at: "2026-08-12T09:00:00Z" },
      { environment: "staging", state: "deploying", started_at: "2026-08-12T09:30:00Z" },
    ]);
    assert.deepEqual(deploy, { prod: "deployed", stage: "in_progress", demo: "none" });
  });
});

describe("buildkiteUrlFromExecutionRef", () => {
  it("parses a Buildkite build URN into a build URL", () => {
    assert.equal(
      buildkiteUrlFromExecutionRef("urn:buildkite:build:gusto:zenpayroll-deployment:192898"),
      "https://buildkite.com/gusto/zenpayroll-deployment/builds/192898",
    );
  });

  it("returns null for a non-Buildkite ref", () => {
    assert.equal(buildkiteUrlFromExecutionRef("urn:some-other-ci:build:gusto:web:1"), null);
  });

  it("returns null for a malformed ref", () => {
    assert.equal(buildkiteUrlFromExecutionRef("urn:buildkite:build:gusto:zenpayroll-deployment:not-a-number"), null);
    assert.equal(buildkiteUrlFromExecutionRef("not a urn at all"), null);
  });

  it("returns null for a missing or non-string ref", () => {
    assert.equal(buildkiteUrlFromExecutionRef(undefined), null);
    assert.equal(buildkiteUrlFromExecutionRef(null), null);
  });
});

describe("parseDeployLinks", () => {
  it("maps each environment's execution_ref to a Buildkite build URL", () => {
    const links = parseDeployLinks([
      { environment: "production", state: "succeeded", execution_ref: "urn:buildkite:build:gusto:zenpayroll-deployment:1" },
      { environment: "staging", state: "deploying", execution_ref: "urn:buildkite:build:gusto:zenpayroll-deployment:2" },
    ]);
    assert.deepEqual(links, {
      prod: "https://buildkite.com/gusto/zenpayroll-deployment/builds/1",
      stage: "https://buildkite.com/gusto/zenpayroll-deployment/builds/2",
      demo: null,
    });
  });

  it("picks the most recent entry per environment, same as parseDeployments", () => {
    const links = parseDeployLinks([
      { environment: "production", state: "failed", started_at: "2026-08-12T10:00:00Z", execution_ref: "urn:buildkite:build:gusto:zenpayroll-deployment:1" },
      { environment: "production", state: "succeeded", started_at: "2026-08-12T10:05:00Z", execution_ref: "urn:buildkite:build:gusto:zenpayroll-deployment:2" },
    ]);
    assert.equal(links.prod, "https://buildkite.com/gusto/zenpayroll-deployment/builds/2");
  });

  it("returns null for an environment with no execution_ref", () => {
    const links = parseDeployLinks([{ environment: "production", state: "succeeded" }]);
    assert.equal(links.prod, null);
  });

  it("returns all null for a missing or non-array deployments field", () => {
    assert.deepEqual(parseDeployLinks(undefined), { prod: null, stage: null, demo: null });
    assert.deepEqual(parseDeployLinks(null), { prod: null, stage: null, demo: null });
    assert.deepEqual(parseDeployLinks([]), { prod: null, stage: null, demo: null });
  });
});

describe("capMergedGroups", () => {
  it("keeps only the 5 most recent merges per repo, newest first", () => {
    const prs = Array.from({ length: 8 }, (_, i) => ({
      number: i,
      mergedAt: `2026-07-${String(10 + i).padStart(2, "0")}T00:00:00Z`,
    }));
    const groups = [{ repo: "a", prs: [...prs] }];
    capMergedGroups(groups);
    assert.equal(groups[0].prs.length, 5);
    // Most recent (number 7) first, oldest kept (number 3) last.
    assert.equal(groups[0].prs[0].number, 7);
    assert.equal(groups[0].prs[4].number, 3);
  });

  it("does not cap repos with fewer than the limit", () => {
    const groups = [{ repo: "a", prs: [{ number: 1, mergedAt: "2026-07-01T00:00:00Z" }] }];
    capMergedGroups(groups);
    assert.equal(groups[0].prs.length, 1);
  });
});

describe("settlePollResults", () => {
  const prev = { mine: ["m0"], reviewed: ["r0"], merged: ["g0"] };

  it("publishes fresh values when every query fulfills", () => {
    const next = settlePollResults(
      { mine: fulfilled(["m1"]), reviewed: fulfilled(["r1"]), merged: fulfilled(["g1"]) },
      prev,
    );
    assert.deepEqual(next, { mine: ["m1"], reviewed: ["r1"], merged: ["g1"] });
  });

  it("retains the last-known value for a single failing query", () => {
    const next = settlePollResults(
      { mine: fulfilled(["m1"]), reviewed: rejected(new Error("HTTP 502")), merged: fulfilled(["g1"]) },
      prev,
    );
    assert.deepEqual(next, { mine: ["m1"], reviewed: ["r0"], merged: ["g1"] });
  });

  it("retains all last-known values when every query fails", () => {
    const next = settlePollResults(
      { mine: rejected(new Error("a")), reviewed: rejected(new Error("b")), merged: rejected(new Error("c")) },
      prev,
    );
    assert.deepEqual(next, prev);
  });

  it("carries the 'assigned' bucket through with no per-key handling", () => {
    const withAssigned = { ...prev, assigned: ["a0"] };
    const next = settlePollResults(
      {
        mine: fulfilled(["m1"]),
        reviewed: fulfilled(["r1"]),
        merged: fulfilled(["g1"]),
        assigned: fulfilled(["a1"]),
      },
      withAssigned,
    );
    assert.deepEqual(next, { mine: ["m1"], reviewed: ["r1"], merged: ["g1"], assigned: ["a1"] });
  });

  it("retains the last-known 'assigned' value when only that query fails", () => {
    const withAssigned = { ...prev, assigned: ["a0"] };
    const next = settlePollResults(
      {
        mine: fulfilled(["m1"]),
        reviewed: fulfilled(["r1"]),
        merged: fulfilled(["g1"]),
        assigned: rejected(new Error("Resource limits for this query exceeded")),
      },
      withAssigned,
    );
    assert.deepEqual(next.assigned, ["a0"]);
  });
});

describe("reviewRequestState", () => {
  const user = (login) => ({ requestedReviewer: { __typename: "User", login } });
  const team = () => ({ requestedReviewer: { __typename: "Team" } });
  const node = (requests = [], reviewers = []) => ({
    reviewRequests: { nodes: requests },
    latestReviews: { nodes: reviewers.map((login) => ({ state: "APPROVED", author: { login, __typename: "User" } })) },
  });

  it("is requested when the PR still lists the viewer, case-insensitively", () => {
    assert.deepEqual(reviewRequestState(node([user("Viewer")]), "viewer"), { requestedOfMe: true, reviewedByMe: false });
  });

  it("is not requested once the viewer's review consumed the request", () => {
    assert.deepEqual(reviewRequestState(node([user("alice")], ["viewer"]), "viewer"), { requestedOfMe: false, reviewedByMe: true });
  });

  it("does not count a team request as a personal one", () => {
    assert.equal(reviewRequestState(node([team()]), "viewer").requestedOfMe, false);
  });

  it("treats a truncated request list without the viewer as still requested", () => {
    const truncated = { ...node([user("alice")]), reviewRequests: { totalCount: 25, nodes: [user("alice")] } };
    assert.equal(reviewRequestState(truncated, "viewer").requestedOfMe, true);
  });

  it("is not requested when a complete request list omits the viewer", () => {
    const complete = { ...node([user("alice")]), reviewRequests: { totalCount: 1, nodes: [user("alice")] } };
    assert.equal(reviewRequestState(complete, "viewer").requestedOfMe, false);
  });

  it("stays requested after a re-request on a PR the viewer already reviewed", () => {
    assert.deepEqual(reviewRequestState(node([user("viewer")], ["viewer"]), "viewer"), { requestedOfMe: true, reviewedByMe: true });
  });

  it("treats every PR as requested when the viewer login is unknown", () => {
    assert.deepEqual(reviewRequestState(node([], ["viewer"]), null), { requestedOfMe: true, reviewedByMe: false });
  });

  it("handles a node with no request or review data", () => {
    assert.deepEqual(reviewRequestState({}, "viewer"), { requestedOfMe: false, reviewedByMe: false });
  });
});

describe("splitReviewGroups", () => {
  const pr = (n, extra = {}) => ({ url: `https://github.com/o/r/pull/${n}`, ci: "passing", createdAt: `2026-01-0${n}T00:00:00Z`, ...extra });
  const urls = (groups) => groups.map((g) => [g.repo, g.prs.map((p) => p.url.split("/").pop())]);

  it("keeps still-requested PRs pending and moves stale search hits to reviewed", () => {
    const { assigned, reviewed } = splitReviewGroups(
      [{ repo: "r", prs: [pr(1, { requestedOfMe: true }), pr(2, { requestedOfMe: false })] }],
      [],
    );
    assert.deepEqual(urls(assigned), [["r", ["1"]]]);
    assert.deepEqual(urls(reviewed), [["r", ["2"]]]);
  });

  it("adds reviewed-by results once, never duplicating a pending PR", () => {
    const { assigned, reviewed } = splitReviewGroups(
      [{ repo: "r", prs: [pr(1, { requestedOfMe: true }), pr(2, { requestedOfMe: false })] }],
      [{ repo: "r", prs: [pr(1), pr(2), pr(3)] }, { repo: "s", prs: [pr(4)] }],
    );
    assert.deepEqual(urls(assigned), [["r", ["1"]]]);
    assert.deepEqual(urls(reviewed), [["r", ["2", "3"]], ["s", ["4"]]]);
  });

  it("keeps a reviewed-by row pending when the PR still requests the viewer", () => {
    const { assigned, reviewed } = splitReviewGroups(
      [{ repo: "r", prs: [pr(1, { requestedOfMe: true })] }],
      [{ repo: "r", prs: [pr(1, { requestedOfMe: true }), pr(2, { requestedOfMe: true }), pr(3, { requestedOfMe: false })] }],
    );
    assert.deepEqual(urls(assigned), [["r", ["1", "2"]]]);
    assert.deepEqual(urls(reviewed), [["r", ["3"]]]);
  });

  it("returns empty buckets for empty input", () => {
    assert.deepEqual(splitReviewGroups([], []), { assigned: [], reviewed: [] });
  });
});

describe("settleReviewResults", () => {
  const requestedGroups = [{ repo: "r", prs: [
    { url: "u1", requestedOfMe: true },
    { url: "u2", requestedOfMe: false },
  ] }];
  const reviewedGroups = [{ repo: "r", prs: [{ url: "u3" }] }];
  const prUrls = (result) => result.value.flatMap((g) => g.prs.map((p) => p.url));

  it("splits both searches into fulfilled assigned and reviewed results", () => {
    const { assigned, reviewed } = settleReviewResults(fulfilled(requestedGroups), fulfilled(reviewedGroups));
    assert.deepEqual(prUrls(assigned), ["u1"]);
    assert.deepEqual([...prUrls(reviewed)].sort(), ["u2", "u3"]);
  });

  it("still refreshes assigned when only the reviewed-by search fails", () => {
    const failure = rejected(new Error("HTTP 502"));
    const { assigned, reviewed } = settleReviewResults(fulfilled(requestedGroups), failure);
    assert.deepEqual(prUrls(assigned), ["u1"]);
    assert.equal(reviewed, failure);
  });

  it("rejects both buckets when the request search fails, so each keeps its last value", () => {
    const failure = rejected(new Error("HTTP 502"));
    const next = settlePollResults(settleReviewResults(failure, fulfilled(reviewedGroups)), { assigned: ["a0"], reviewed: ["r0"] });
    assert.deepEqual(next, { assigned: ["a0"], reviewed: ["r0"] });
  });
});

describe("collectSearchPages", () => {
  const node = (n) => ({ number: n, url: `https://github.com/o/r/pull/${n}` });
  const page = (numbers, hasNextPage, endCursor = "cursor") => ({
    nodes: numbers.map(node),
    pageInfo: { hasNextPage, endCursor: hasNextPage ? endCursor : null },
  });

  it("concatenates pages in order, following endCursor", async () => {
    const pages = [page([1, 2], true, "c1"), page([3, 4], false)];
    const seenCursors = [];
    const nodes = await collectSearchPages(async (after) => {
      seenCursors.push(after);
      return pages.shift();
    });
    assert.deepEqual(nodes.map((n) => n.number), [1, 2, 3, 4]);
    assert.deepEqual(seenCursors, [null, "c1"]);
  });

  it("dedupes by url when cursor drift repeats a PR across pages", async () => {
    const pages = [page([1, 2], true, "c1"), page([2, 3], false)];
    const nodes = await collectSearchPages(async () => pages.shift());
    assert.deepEqual(nodes.map((n) => n.number), [1, 2, 3]);
  });

  it("short-circuits after one page when hasNextPage is false", async () => {
    let calls = 0;
    const nodes = await collectSearchPages(async () => {
      calls++;
      return page([1], false);
    });
    assert.equal(calls, 1);
    assert.equal(nodes.length, 1);
  });

  it("stops at the page cap even while GitHub still reports a next page", async () => {
    let calls = 0;
    const nodes = await collectSearchPages(async () => {
      calls++;
      return page([calls], true, `c${calls}`);
    }, 2);
    assert.equal(calls, 2);
    assert.deepEqual(nodes.map((n) => n.number), [1, 2]);
  });

  it("defaults to a two-page cap", async () => {
    let calls = 0;
    await collectSearchPages(async () => {
      calls++;
      return page([calls], true, `c${calls}`);
    });
    assert.equal(calls, 2);
  });

  it("stops when hasNextPage is true but no cursor came back", async () => {
    let calls = 0;
    const nodes = await collectSearchPages(async () => {
      calls++;
      return { nodes: [node(1)], pageInfo: { hasNextPage: true, endCursor: null } };
    });
    assert.equal(calls, 1);
    assert.equal(nodes.length, 1);
  });

  it("tolerates a page with no nodes or pageInfo", async () => {
    const nodes = await collectSearchPages(async () => ({}));
    assert.deepEqual(nodes, []);
  });
});

describe("mineQueries", () => {
  it("splits a base query into authored and assigned variants", () => {
    assert.deepEqual(mineQueries("is:pr is:open"), [
      "is:pr is:open author:@me",
      "is:pr is:open assignee:@me",
    ]);
  });
});

describe("mergeSearchNodes", () => {
  const node = (repo, number, tag) => ({ number, tag, repository: { nameWithOwner: repo } });

  it("concatenates result sets in order", () => {
    const merged = mergeSearchNodes([[node("o/a", 1)], [node("o/b", 2)]]);
    assert.deepEqual(merged.map((n) => `${n.repository.nameWithOwner}#${n.number}`), ["o/a#1", "o/b#2"]);
  });

  it("keeps a PR that is both authored and assigned only once, first occurrence wins", () => {
    const merged = mergeSearchNodes([
      [node("o/a", 1, "authored"), node("o/a", 2, "authored")],
      [node("o/a", 1, "assigned"), node("o/a", 3, "assigned")],
    ]);
    assert.deepEqual(merged.map((n) => [n.number, n.tag]), [[1, "authored"], [2, "authored"], [3, "assigned"]]);
  });

  it("treats the same number in different repos as distinct PRs", () => {
    const merged = mergeSearchNodes([[node("o/a", 1)], [node("o/b", 1)]]);
    assert.equal(merged.length, 2);
  });

  it("handles empty result sets", () => {
    assert.deepEqual(mergeSearchNodes([[], []]), []);
    assert.deepEqual(mergeSearchNodes([]), []);
  });
});

describe("RETRYABLE_ERROR", () => {
  it("matches the GraphQL resource-limit error, whatever its casing", () => {
    assert.match("Resource limits for this query exceeded", RETRYABLE_ERROR);
    assert.match("gh: resource limits for this query exceeded (see docs)", RETRYABLE_ERROR);
  });

  it("still matches the transient gateway errors", () => {
    assert.match("gh: HTTP 502 Bad Gateway", RETRYABLE_ERROR);
    assert.match("gh: HTTP 503 Service Unavailable", RETRYABLE_ERROR);
    assert.match("gh: HTTP 504 Gateway Timeout", RETRYABLE_ERROR);
  });

  it("does not match errors that should surface immediately", () => {
    assert.doesNotMatch("gh: HTTP 401 Unauthorized", RETRYABLE_ERROR);
    assert.doesNotMatch("gh: HTTP 500 Internal Server Error", RETRYABLE_ERROR);
    assert.doesNotMatch("Field 'bogus' doesn't exist on type 'PullRequest'", RETRYABLE_ERROR);
  });
});

describe("isTerminalDeploy", () => {
  it("is terminal when every environment has settled (deployed/none/errored)", () => {
    assert.equal(isTerminalDeploy({ prod: "deployed", stage: "deployed", demo: "deployed" }), true);
    // Common partial-deploy case: a repo that only deploys to prod. This must be
    // terminal so the cache engages instead of re-fetching forever.
    assert.equal(isTerminalDeploy({ prod: "deployed", stage: "none", demo: "none" }), true);
    assert.equal(isTerminalDeploy({ prod: "errored", stage: "none", demo: "deployed" }), true);
  });

  it("treats null (404 = repo not tracked) as terminal", () => {
    assert.equal(isTerminalDeploy(null), true);
  });

  it("is not terminal when any environment is still in_progress or unknown", () => {
    assert.equal(isTerminalDeploy({ prod: "deployed", stage: "in_progress", demo: "none" }), false);
    assert.equal(isTerminalDeploy({ prod: "deployed", stage: "unknown", demo: "deployed" }), false);
  });
});

describe("resolveDeploy cache", () => {
  it("does not re-fetch a fully-deployed (terminal) SHA", async () => {
    const cache = new Map();
    const terminal = { prod: "deployed", stage: "deployed", demo: "deployed" };
    let calls = 0;
    const fetcher = async () => { calls++; return terminal; };
    await resolveDeploy("sha1", fetcher, cache);
    const second = await resolveDeploy("sha1", fetcher, cache);
    assert.equal(calls, 1);
    assert.deepEqual(second, terminal);
  });

  it("caches a partial deploy (prod-only) as terminal so it is not re-fetched", async () => {
    const cache = new Map();
    const partial = { prod: "deployed", stage: "none", demo: "none" };
    let calls = 0;
    const fetcher = async () => { calls++; return partial; };
    await resolveDeploy("sha2", fetcher, cache);
    const second = await resolveDeploy("sha2", fetcher, cache);
    assert.equal(calls, 1);
    assert.deepEqual(second, partial);
  });

  it("re-fetches an in-progress SHA every time (not cached)", async () => {
    const cache = new Map();
    const deploying = { prod: "deployed", stage: "in_progress", demo: "none" };
    let calls = 0;
    const fetcher = async () => { calls++; return deploying; };
    await resolveDeploy("sha4", fetcher, cache);
    await resolveDeploy("sha4", fetcher, cache);
    assert.equal(calls, 2);
    assert.equal(cache.has("sha4"), false);
  });

  it("re-fetches an unknown (off-VPN) SHA so it self-heals", async () => {
    const cache = new Map();
    const unknown = { prod: "unknown", stage: "unknown", demo: "unknown" };
    let calls = 0;
    const fetcher = async () => { calls++; return unknown; };
    await resolveDeploy("sha3", fetcher, cache);
    await resolveDeploy("sha3", fetcher, cache);
    assert.equal(calls, 2);
    assert.equal(cache.has("sha3"), false);
  });

  it("caches a null result (per-sha 404) so it is never re-fetched", async () => {
    const cache = new Map();
    let calls = 0;
    const fetcher = async () => { calls++; return null; };
    const first = await resolveDeploy("sha5", fetcher, cache);
    const second = await resolveDeploy("sha5", fetcher, cache);
    assert.equal(calls, 1);
    assert.equal(first, null);
    assert.equal(second, null);
  });

  it("scopes the null (404) cache to the sha, not the repo — a sibling sha still fetches", async () => {
    const cache = new Map();
    let calls = 0;
    // A 404'd sha (e.g. not-yet-ingested commit) must not suppress another sha's lookup.
    const fetcher = async (sha) => { calls++; return sha === "sha404" ? null : { prod: "deployed", stage: "none", demo: "none" }; };
    await resolveDeploy("sha404", () => fetcher("sha404"), cache);
    const other = await resolveDeploy("shaLive", () => fetcher("shaLive"), cache);
    assert.equal(calls, 2);
    assert.deepEqual(other, { prod: "deployed", stage: "none", demo: "none" });
  });
});

describe("deployStateIsTracked", () => {
  it("counts a repo as tracked once a real deployment state is observed", () => {
    assert.equal(deployStateIsTracked({ prod: "deployed", stage: "none", demo: "none" }), true);
    assert.equal(deployStateIsTracked({ prod: "none", stage: "in_progress", demo: "none" }), true);
    assert.equal(deployStateIsTracked({ prod: "none", stage: "none", demo: "errored" }), true);
  });

  it("does NOT treat the all-unknown sentinel (API unreachable / off-VPN) as tracked", () => {
    assert.equal(deployStateIsTracked({ prod: "unknown", stage: "unknown", demo: "unknown" }), false);
  });

  it("does NOT treat a null (per-sha 404) result as tracked", () => {
    assert.equal(deployStateIsTracked(null), false);
  });

  it("does NOT treat an all-none result as tracked", () => {
    assert.equal(deployStateIsTracked({ prod: "none", stage: "none", demo: "none" }), false);
  });
});

describe("shouldShowDeployDots", () => {
  it("hides dots when there is no deploy object (null 404 / not enriched yet)", () => {
    assert.equal(shouldShowDeployDots(null, false), false);
    assert.equal(shouldShowDeployDots(null, true), false);
  });

  it("hides all-none dots for an untracked repo", () => {
    assert.equal(shouldShowDeployDots({ prod: "none", stage: "none", demo: "none" }, false), false);
  });

  it("shows all-none dots for a tracked repo (PR waiting to start deploying)", () => {
    assert.equal(shouldShowDeployDots({ prod: "none", stage: "none", demo: "none" }, true), true);
  });

  it("shows dots whenever any environment has a real state, tracked or not", () => {
    assert.equal(shouldShowDeployDots({ prod: "deployed", stage: "none", demo: "none" }, false), true);
    assert.equal(shouldShowDeployDots({ prod: "none", stage: "in_progress", demo: "none" }, false), true);
  });

  it("hides all-unknown dots for an untracked repo (transient API failure, not evidence of tracking)", () => {
    assert.equal(shouldShowDeployDots({ prod: "unknown", stage: "unknown", demo: "unknown" }, false), false);
  });

  it("shows all-unknown dots for a tracked repo (API temporarily unreachable, but repo is known to deploy)", () => {
    assert.equal(shouldShowDeployDots({ prod: "unknown", stage: "unknown", demo: "unknown" }, true), true);
  });
});

const actor = (login, type = "User") => ({ login, __typename: type });
const review = (state, a) => ({ state, author: a });
const thread = (isResolved, a, extra = {}) => ({ isResolved, isOutdated: false, comments: { nodes: a ? [{ author: a }] : [] }, ...extra });
const prNode = ({ reviews, threads, hasPreviousPage = false, author = "carol" } = {}) => ({
  author: { login: author },
  latestReviews: reviews ? { nodes: reviews } : undefined,
  reviewThreads: threads ? { pageInfo: { hasPreviousPage }, nodes: threads } : undefined,
});

describe("isBotActor", () => {
  it("is true for a Bot-typed account", () => {
    assert.equal(isBotActor(actor("example-bot", "Bot")), true);
  });

  it("is false for a User-typed account, even with [bot] in the login", () => {
    assert.equal(isBotActor(actor("alice")), false);
    assert.equal(isBotActor(actor("alice[bot]")), false);
  });

  it("is false for a missing actor", () => {
    assert.equal(isBotActor(null), false);
  });
});

describe("summarizeReviewers", () => {
  const empty = { approved: [], blocked: [], unresolvedThreads: 0, threadsSeen: 0 };

  it("returns empty groups for a PR with no reviews or threads", () => {
    assert.deepEqual(summarizeReviewers({ author: { login: "carol" } }, { viewerLogin: null }), {
      human: empty, bot: empty, blockingThreads: 0, threadsTruncated: false,
    });
  });

  it("counts an unresolved thread as blocking only when its author has not approved", () => {
    const r = summarizeReviewers(prNode({
      reviews: [review("APPROVED", actor("alice")), review("APPROVED", actor("example-bot", "Bot"))],
      threads: [
        thread(false, actor("Alice")),
        thread(false, actor("example-bot", "Bot")),
        thread(false, actor("bob")),
        thread(true, actor("dave")),
      ],
    }), { viewerLogin: null });
    assert.equal(r.blockingThreads, 1);
    assert.equal(r.human.unresolvedThreads, 2);
    assert.equal(r.bot.unresolvedThreads, 1);
  });

  it("records a human changes-requested review as blocked", () => {
    const r = summarizeReviewers(prNode({ reviews: [review("CHANGES_REQUESTED", actor("alice"))] }), { viewerLogin: null });
    assert.deepEqual(r.human.blocked, ["alice"]);
    assert.deepEqual(r.bot.blocked, []);
  });

  it("records a bot approval under bot, and two human approvals under human", () => {
    const r = summarizeReviewers(prNode({ reviews: [
      review("APPROVED", actor("example-bot", "Bot")),
      review("APPROVED", actor("alice")),
      review("APPROVED", actor("bob")),
    ] }), { viewerLogin: null });
    assert.deepEqual(r.bot.approved, ["example-bot"]);
    assert.deepEqual(r.human.approved, ["alice", "bob"]);
  });

  it("ignores COMMENTED and DISMISSED reviews", () => {
    const r = summarizeReviewers(prNode({ reviews: [
      review("COMMENTED", actor("alice")),
      review("DISMISSED", actor("bob")),
    ] }), { viewerLogin: null });
    assert.deepEqual(r.human, empty);
  });

  it("skips a review with a null author", () => {
    const r = summarizeReviewers(prNode({ reviews: [review("APPROVED", null)] }), { viewerLogin: null });
    assert.deepEqual(r.human, empty);
    assert.deepEqual(r.bot, empty);
  });

  it("counts unresolved threads, including outdated ones, and skips resolved ones", () => {
    const r = summarizeReviewers(prNode({ threads: [
      thread(false, actor("alice")),
      thread(false, actor("alice"), { isOutdated: true }),
      thread(true, actor("alice")),
    ] }), { viewerLogin: null });
    assert.equal(r.human.unresolvedThreads, 2);
  });

  it("attributes a thread to its first comment's author", () => {
    const r = summarizeReviewers(prNode({ threads: [thread(false, actor("example-bot", "Bot"))] }), { viewerLogin: null });
    assert.equal(r.bot.unresolvedThreads, 1);
    assert.equal(r.human.unresolvedThreads, 0);
  });

  it("skips a thread with no comments or a null first-comment author", () => {
    const r = summarizeReviewers(prNode({ threads: [thread(false, null), { isResolved: false, comments: { nodes: [{ author: null }] } }] }), { viewerLogin: null });
    assert.deepEqual(r.human, empty);
    assert.deepEqual(r.bot, empty);
  });

  it("excludes the viewer's own reviews and threads, case-insensitively", () => {
    const r = summarizeReviewers(prNode({
      reviews: [review("APPROVED", actor("Alice")), review("APPROVED", actor("bob"))],
      threads: [thread(false, actor("ALICE")), thread(false, actor("bob"))],
    }), { viewerLogin: "alice" });
    assert.deepEqual(r.human.approved, ["bob"]);
    assert.equal(r.human.unresolvedThreads, 1);
  });

  it("excludes threads started by the PR author", () => {
    const r = summarizeReviewers(prNode({ author: "carol", threads: [thread(false, actor("Carol")), thread(false, actor("alice"))] }), { viewerLogin: null });
    assert.equal(r.human.unresolvedThreads, 1);
  });

  it("counts threadsSeen per group, resolved and unresolved", () => {
    const r = summarizeReviewers(prNode({ threads: [
      thread(true, actor("example-bot", "Bot")),
      thread(true, actor("example-bot", "Bot")),
      thread(false, actor("example-bot", "Bot")),
      thread(true, actor("alice")),
    ] }), { viewerLogin: null });
    assert.equal(r.bot.threadsSeen, 3);
    assert.equal(r.bot.unresolvedThreads, 1);
    assert.equal(r.human.threadsSeen, 1);
    assert.equal(r.human.unresolvedThreads, 0);
  });

  it("leaves the viewer's, the PR author's and authorless threads out of threadsSeen", () => {
    const r = summarizeReviewers(prNode({ author: "carol", threads: [
      thread(true, actor("Alice")),
      thread(true, actor("carol")),
      thread(true, null),
      thread(true, actor("example-bot", "Bot")),
    ] }), { viewerLogin: "alice" });
    assert.equal(r.human.threadsSeen, 0);
    assert.equal(r.bot.threadsSeen, 1);
  });

  it("reports threadsTruncated from hasPreviousPage", () => {
    assert.equal(summarizeReviewers(prNode({ threads: [], hasPreviousPage: true }), { viewerLogin: null }).threadsTruncated, true);
    assert.equal(summarizeReviewers(prNode({ threads: [], hasPreviousPage: false }), { viewerLogin: null }).threadsTruncated, false);
  });
});

describe("resolveViewerLogin", () => {
  it("returns the trimmed login from gh", async () => {
    const exec = async () => ({ stdout: "alice\n" });
    assert.equal(await resolveViewerLogin(exec), "alice");
  });

  it("returns null when gh fails", async () => {
    const exec = async () => { throw new Error("gh: not logged in"); };
    assert.equal(await resolveViewerLogin(exec), null);
  });

  it("returns null for empty output", async () => {
    const exec = async () => ({ stdout: "  \n" });
    assert.equal(await resolveViewerLogin(exec), null);
  });
});

describe("formatThreadCount", () => {
  it("shows the exact count when not truncated and under 10", () => {
    assert.equal(formatThreadCount(3, false), "3");
    assert.equal(formatThreadCount(9, false), "9");
  });

  it("appends + when the thread list was truncated", () => {
    assert.equal(formatThreadCount(3, true), "3+");
  });

  it("caps at 9+ above nine, truncated or not", () => {
    assert.equal(formatThreadCount(10, true), "9+");
    assert.equal(formatThreadCount(10, false), "9+");
  });
});

describe("isMergeable", () => {
  it("is true for CLEAN and HAS_HOOKS", () => {
    assert.equal(isMergeable({ mergeStateStatus: "CLEAN" }), true);
    assert.equal(isMergeable({ mergeStateStatus: "HAS_HOOKS" }), true);
  });

  it("is false for blocked, behind, dirty, or unstable PRs", () => {
    for (const s of ["BLOCKED", "BEHIND", "DIRTY", "UNSTABLE", "UNKNOWN", undefined]) {
      assert.equal(isMergeable({ mergeStateStatus: s }), false);
    }
  });

  it("treats BLOCKED as ready only when approved with passing CI", () => {
    const blocked = { mergeStateStatus: "BLOCKED", reviewDecision: "APPROVED" };
    assert.equal(isMergeable(blocked, { status: "approved", ci: "passing" }), true);
    assert.equal(isMergeable(blocked, { status: "approved", ci: "failing" }), false);
    assert.equal(isMergeable(blocked, { status: "approved", ci: "running" }), false);
    assert.equal(isMergeable({ ...blocked, reviewDecision: "REVIEW_REQUIRED" }, { ci: "passing" }), false);
    assert.equal(isMergeable(blocked), false);
  });

  it("never treats conflicting or out-of-date PRs as ready", () => {
    for (const s of ["DIRTY", "BEHIND"]) {
      assert.equal(isMergeable({ mergeStateStatus: s, reviewDecision: "APPROVED" }, { ci: "passing" }), false);
    }
  });

  it("is false when queued or failed in a merge queue", () => {
    for (const status of ["queued", "queue_failed"]) {
      assert.equal(isMergeable({ mergeStateStatus: "CLEAN" }, { status, ci: "passing" }), false);
    }
  });

  it("is false for drafts, queued, and merged PRs", () => {
    assert.equal(isMergeable({ mergeStateStatus: "CLEAN", isDraft: true }), false);
    assert.equal(isMergeable({ mergeStateStatus: "CLEAN", isInMergeQueue: true }), false);
    assert.equal(isMergeable({ mergeStateStatus: "CLEAN", mergedAt: "2026-10-01T00:00:00Z" }), false);
  });
});

describe("stackInfo", () => {
  const repo = { defaultBranchRef: { name: "main" } };

  it("reports the id, slot, size and base branch of a PR in a native stack", () => {
    const info = stackInfo({ baseRefName: "feature-a", repository: repo, stackEntry: { position: 2 }, stack: { id: "stack-a", size: 4, baseRefName: "main" } });
    assert.deepEqual(info, { stack: { id: "stack-a", position: 2, size: 4, base: "main" }, offBase: null });
  });

  it("has a null id, size and base when only the slot is known", () => {
    const info = stackInfo({ baseRefName: "feature-a", repository: repo, stackEntry: { position: 2 } });
    assert.deepEqual(info.stack, { id: null, position: 2, size: null, base: null });
  });

  it("does not flag a stacked PR for targeting a non-default base", () => {
    assert.equal(stackInfo({ baseRefName: "feature-a", repository: repo, stackEntry: { position: 2 } }).offBase, null);
  });

  it("flags an unstacked PR whose base is not the default branch", () => {
    assert.deepEqual(stackInfo({ baseRefName: "feature-a", repository: repo }), { stack: null, offBase: "feature-a" });
  });

  it("is plain for an unstacked PR targeting the default branch", () => {
    assert.deepEqual(stackInfo({ baseRefName: "main", repository: repo }), { stack: null, offBase: null });
  });

  it("never flags a PR when the default branch is unknown", () => {
    assert.deepEqual(stackInfo({ baseRefName: "feature-a", repository: {} }), { stack: null, offBase: null });
  });
});

describe("ciStatus", () => {
  const passingRun = { name: "unit-tests", status: "COMPLETED", conclusion: "SUCCESS" };
  const failingRun = { name: "lint", status: "COMPLETED", conclusion: "FAILURE" };
  const gateRun = { name: "org/approval-gate", status: "COMPLETED", conclusion: "FAILURE" };
  const gateStatus = { context: "ci/approval-gate", state: "FAILURE" };

  it("counts every check when nothing is ignored", () => {
    assert.equal(ciStatus([passingRun, gateRun]), "failing");
    assert.equal(ciStatus([passingRun, gateStatus], []), "failing");
    assert.equal(ciStatus([]), "none");
  });

  it("ignores a check run by name and a commit status by context", () => {
    assert.equal(ciStatus([passingRun, gateRun, gateStatus], ["org/approval-gate", "ci/approval-gate"]), "passing");
  });

  it("ignores a pending gate", () => {
    assert.equal(ciStatus([passingRun, { ...gateStatus, state: "PENDING" }], ["ci/approval-gate"]), "passing");
  });

  it("still reports failures from other checks", () => {
    assert.equal(ciStatus([failingRun, gateRun], ["org/approval-gate"]), "failing");
  });

  it("matches the whole name only", () => {
    assert.equal(ciStatus([gateRun], ["approval-gate", "org/approval"]), "failing");
  });

  it("is none when every check is ignored", () => {
    assert.equal(ciStatus([gateRun], ["org/approval-gate"]), "none");
  });
});

describe("summarize with ignoredChecks", () => {
  const node = (gateState) => ({
    mergeStateStatus: "BLOCKED",
    reviewDecision: "APPROVED",
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [
      { name: "unit-tests", status: "COMPLETED", conclusion: "SUCCESS" },
      { context: "org/approval-gate", state: gateState },
    ] } } } }] },
  });
  const options = { ignoredChecks: ["org/approval-gate"] };

  it("drops the ignored check from ci without calling a gated PR ready to merge", () => {
    const pr = summarize(node("FAILURE"), options);
    assert.equal(pr.ci, "passing");
    assert.equal(pr.mergeable, false);
  });

  it("is ready to merge once the ignored check passes", () => {
    assert.equal(summarize(node("SUCCESS"), options).mergeable, true);
  });
});
