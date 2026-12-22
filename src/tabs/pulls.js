// src/tabs/pulls.js — Tab module: GitHub PR monitoring
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { startPolling } from "../utils.js";
import { resolveOffBaseComment } from "../pr-comment.js";

const execFileAsync = promisify(execFile);

const ghAvailable = (() => {
  try { execFileSync("which", ["gh"], { encoding: "utf-8" }); return true; }
  catch { return false; }
})();

export const defaults = {
  enabled: true,
  orgFilter: null,
  // Enrich merged PRs with deploy-status dots from an external deploy-status API.
  // Off unless a base URL is configured (deployStatusUrl or DEPLOY_STATUS_API_URL).
  deployStatus: true,
  deployStatusUrl: null,
  // SLA (in days) for open PRs in the Mine/Reviews sub-tabs. Nullable to allow disabling.
  slaDays: 2,
  // Comment text for the "use a stack" action on PRs aimed at a non-default base (or set
  // OFF_BASE_COMMENT). Null hides the action. Never hardcode it: this repository is public.
  offBaseComment: null,
  // Names of checks left out of the CI status, e.g. approval gates that stay red until
  // someone reviews. Exact match on a check run's name or a commit status's context.
  ignoredChecks: [],
};

// Base URL of the deploy-status API, resolved at init() from config or the
// DEPLOY_STATUS_API_URL env var. Left null when unset, which disables enrichment.
// Do not hardcode a host here — this repository is public (see CLAUDE.md).
let deployStatusBase = null;

// Fairness caps for the merged view (design: 5 most recent per repo, last 30 days).
const MERGED_PER_REPO_CAP = 5;
const MERGED_WINDOW_DAYS = 30;

// The deploy-status API's deployment state enum:
// deploying | succeeded | failed | canceled | blocked. Only `deploying` is non-terminal.
function deployStateToIndicator(state) {
  if (state === "succeeded") return "deployed";
  if (state === "deploying") return "in_progress";
  if (state === "failed" || state === "canceled" || state === "blocked") return "errored";
  return "unknown";
}

const DEPLOY_ENV_KEYS = { production: "prod", staging: "stage", demo: "demo" };

// Concurrency-limited enrichment pool so we don't fire N deploy-status requests at once.
const DEPLOY_STATUS_CONCURRENCY = 6;

// Per-SHA cache: SHAs whose tracked environments have all settled (no in_progress or
// unknown) are terminal and never re-fetched. Everything still deploying or unknown
// re-fetches each poll.
const deployCache = new Map(); // sha -> { deploy, fetchedAt }

// Repos that have ever returned a real (observed) deploy state. Persists across polls so
// all-"none" PRs from a tracked repo still show dots (they're just waiting to deploy).
const deployTrackedRepos = new Set();

const PR_QUERY = `
query($q: String!, $n: Int!, $after: String) {
  search(query: $q, type: ISSUE, first: $n, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number
        title
        url
        isDraft
        isInMergeQueue
        createdAt
        mergedAt
        headRefName
        baseRefName
        stackEntry { position }
        stack { id size baseRefName }
        reviewDecision
        mergeStateStatus
        mergeCommit { oid }
        author { login }
        repository { nameWithOwner defaultBranchRef { name } }
        timelineItems(itemTypes: [READY_FOR_REVIEW_EVENT], last: 1) {
          nodes { ... on ReadyForReviewEvent { createdAt } }
        }
        commits(last: 1) {
          nodes {
            commit {
              statusCheckRollup {
                contexts(first: 50) {
                  nodes {
                    ... on CheckRun { name conclusion status checkSuite { app { slug } } }
                    ... on StatusContext { context state }
                  }
                }
              }
            }
          }
        }
        latestReviews(first: 50) {
          totalCount
          nodes { state author { login __typename } }
        }
        # GraphQL rate-limit cost multiplies nested lists by their maximum size, so this
        # cap is a budget: first: 10 keeps a 50-PR page near 7 points, first: 100 is 53.
        # last: older threads get resolved first, so the newest window likeliest holds open ones.
        reviewThreads(last: 10) {
          pageInfo { hasPreviousPage }
          nodes { isResolved isOutdated comments(first: 1) { nodes { author { login __typename } } } }
        }
        # Authoritative "still awaiting review" list; the search index lags it. A 50-PR
        # page with this field costs 8 points.
        reviewRequests(first: 20) {
          totalCount
          nodes { requestedReviewer { __typename ... on User { login } } }
        }
      }
    }
  }
}`;

let cfg;
let onUpdateCb = () => {};
let data = { mine: [], merged: [], assigned: [], reviewed: [] };

async function init(tabConfig, onUpdate) {
  cfg = { ...defaults, ...tabConfig };
  deployStatusBase = cfg.deployStatusUrl || process.env.DEPLOY_STATUS_API_URL || null;

  tab.enabled = cfg.enabled;
  tab.available = ghAvailable;
  tab.hint = ghAvailable ? null : "GitHub CLI (gh) not found. Install it with: brew install gh";
  tab.slaDays = cfg.slaDays;
  tab.offBaseComment = resolveOffBaseComment(cfg);

  console.log(`Config: pulls ${cfg.enabled ? "enabled" : "disabled"}${ghAvailable ? "" : " (gh CLI not found)"}`);
  if (!cfg.enabled || !ghAvailable) return;

  onUpdateCb = onUpdate;
  tab.refresh = await startPolling("Pulls", poll, onUpdate, 2 * 60 * 1000);
}

// The signed-in user's login, used to leave their own reviews out of the reviewer groups.
// Cached once resolved; null (lookup failed) means no exclusion is applied this poll and
// the lookup is retried on the next one.
let viewerLogin = null;

export async function resolveViewerLogin(exec = execFileAsync) {
  try {
    const { stdout } = await exec("gh", ["api", "user", "--jq", ".login"], { timeout: 30000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function poll() {
  viewerLogin ??= await resolveViewerLogin();
  const mergedSince = new Date(Date.now() - MERGED_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
  // allSettled keeps the queries independent: a single failing query (e.g. a GitHub 502)
  // retains its last-known data while the others still update, instead of failing the
  // whole poll and letting the display go stale.
  const [mine, requested, reviewedBy, merged] = await Promise.allSettled([
    searchPrs(mineQueries("is:pr is:open archived:false"), () => true, prPriority),
    // Requests addressed to me personally rather than to one of my teams. The search index
    // lags the PR record, so a PR keeps matching for a while after my review consumed the
    // request; settleReviewResults re-checks each row against its own reviewRequests.
    searchPrs("is:pr is:open archived:false user-review-requested:@me draft:false", (pr) => !pr.isDraft, reviewPriority),
    // `sort:updated-desc` makes any truncation deterministic (most recently updated first)
    // instead of an arbitrary slice of a drifting result set — same as the merged query.
    // `-author:@me` because replying to a review thread on my own PR counts as a review.
    searchPrs("is:pr is:open archived:false reviewed-by:@me -author:@me draft:false sort:updated-desc", (pr) => !pr.isDraft, reviewPriority),
    // GitHub search has no merged-date sort, so `sort:updated-desc` is the closest
    // proxy to skew the returned window toward the most recent merges.
    searchMerged(mineQueries(`is:pr archived:false is:merged merged:>=${mergedSince} sort:updated-desc`)),
  ]);

  data = settlePollResults({ mine, merged, ...settleReviewResults(requested, reviewedBy) }, data);
  // Only re-enrich when the merged query actually refreshed; on failure the retained
  // groups were already enriched by an earlier poll. Deploy dots fill in via a follow-up
  // onUpdate from enrichInBackground so the deploy-status fetch never blocks the initial
  // render (each fetch can run its full 10s abort timeout when the API is unreachable).
  if (merged.status === "fulfilled" && cfg.deployStatus && deployStatusBase) enrichInBackground(data.merged);
}

// Merge a batch of Promise.allSettled results into the next data snapshot. Each
// fulfilled query publishes its fresh value; each rejected query retains its last-known
// value from `prev` so a single failing query (e.g. a GitHub 502) never blanks the tab.
export function settlePollResults(results, prev) {
  const next = {};
  for (const [key, result] of Object.entries(results)) {
    if (result.status === "fulfilled") {
      next[key] = result.value;
    } else {
      console.error(`PR fetch error (${key}):`, result.reason?.message || result.reason);
      next[key] = prev[key];
    }
  }
  return next;
}

// Turns the two review searches into the settled `assigned` (still awaiting my review) and
// `reviewed` (open PRs I was requested on or have reviewed, no longer awaiting me) results.
// `assigned` only needs the request search, so it still refreshes when the reviewed-by
// search fails; `reviewed` needs both, and retains its last-known value if either fails.
export function settleReviewResults(requested, reviewedBy) {
  if (requested.status !== "fulfilled") return { assigned: requested, reviewed: requested };
  const reviewedGroups = reviewedBy.status === "fulfilled" ? reviewedBy.value : [];
  const { assigned, reviewed } = splitReviewGroups(requested.value, reviewedGroups);
  return {
    assigned: { status: "fulfilled", value: assigned },
    reviewed: reviewedBy.status === "fulfilled" ? { status: "fulfilled", value: reviewed } : reviewedBy,
  };
}

// A row from either search is pending while the PR itself still lists me as a requested
// reviewer, since the index lags in both directions (a re-request after my review may not
// have reached `user-review-requested:@me` yet). Everything else lands in `reviewed`.
// Each PR appears once, with pending taking precedence.
export function splitReviewGroups(requestedGroups, reviewedGroups, sortFn = reviewPriority) {
  const pending = [];
  const rest = [];
  for (const group of [...requestedGroups, ...reviewedGroups]) {
    for (const pr of group.prs) (pr.requestedOfMe ? pending : rest).push([group.repo, pr]);
  }
  const seen = new Set();
  const once = ([, pr]) => !seen.has(pr.url) && seen.add(pr.url);
  const assigned = pending.filter(once);
  const reviewed = rest.filter(once);
  return { assigned: groupByRepo(assigned, sortFn), reviewed: groupByRepo(reviewed, sortFn) };
}

// [repoName, pr] pairs -> [{ repo, prs }], each group sorted by priority and the groups
// ordered largest first.
function groupByRepo(entries, sortFn) {
  const byRepo = new Map();
  for (const [repo, pr] of entries) {
    if (!byRepo.has(repo)) byRepo.set(repo, []);
    byRepo.get(repo).push(pr);
  }
  const groups = [];
  for (const [repo, prs] of byRepo) {
    sortPrsByPriority(prs, sortFn);
    groups.push({ repo, prs });
  }
  groups.sort((a, b) => b.prs.length - a.prs.length);
  return groups;
}

// "Mine" covers PRs I authored and PRs I took over from someone else (assigned to me).
// GitHub search can't OR the author/assignee qualifiers, so each becomes its own query.
export function mineQueries(base) {
  return [`${base} author:@me`, `${base} assignee:@me`];
}

async function searchMerged(queries) {
  const groups = await searchPrs(queries, () => true, mergedPriority);
  capMergedGroups(groups);
  return groups;
}

// Enrich merged groups with deploy status out of band, then push a follow-up update.
// Never throws into poll(): per-PR network/HTTP failures resolve to "unknown"; 404s resolve to null.
// Guards against calling onUpdateCb() when a newer poll has already replaced data.merged,
// which would otherwise trigger a render showing the new merged list without deploy dots.
async function enrichInBackground(groups) {
  try {
    await enrichDeployStatus(groups);
    if (data.merged === groups) onUpdateCb();
  } catch (err) {
    console.error("[pulls] deploy enrichment error:", err.message);
  }
}

// Fairness cap: keep the N most recent merges per repo (by mergedAt desc).
export function capMergedGroups(groups, cap = MERGED_PER_REPO_CAP) {
  for (const group of groups) {
    group.prs.sort((a, b) => new Date(b.mergedAt || 0) - new Date(a.mergedAt || 0));
    group.prs = group.prs.slice(0, cap);
  }
  return groups;
}

// Fetch deploy status for every capped PR, bounded by a small pool.
// Network/HTTP failures resolve to "unknown"; 404s resolve to null. Never throws out of poll().
async function enrichDeployStatus(groups) {
  const tasks = [];
  for (const group of groups) {
    for (const pr of group.prs) tasks.push(pr);
  }

  let cursor = 0;
  const worker = async () => {
    while (cursor < tasks.length) {
      const pr = tasks[cursor++];
      pr.deploy = await deployForSha(pr.repoWithOwner, pr.mergeCommitOid);
      pr.deployLinks = deployLinksForSha(pr.mergeCommitOid);
      if (deployStateIsTracked(pr.deploy)) deployTrackedRepos.add(pr.repoWithOwner);
    }
  };
  const pool = Array.from({ length: Math.min(DEPLOY_STATUS_CONCURRENCY, tasks.length) }, worker);
  await Promise.all(pool);

  for (const group of groups) {
    for (const pr of group.prs) {
      pr.repoTracked = deployTrackedRepos.has(pr.repoWithOwner);
    }
  }
}

// sha -> links object. Populated in lockstep with deployCache: the wrapped fetcher below
// only runs when resolveDeploy actually does a network fetch (i.e. not on a cache hit), so
// this stays in sync with whatever deploy state resolveDeploy is currently serving for a sha.
const deployLinksCache = new Map();

async function deployForSha(repoWithOwner, sha) {
  if (!sha) return null;
  return resolveDeploy(sha, async () => {
    const { deploy, links } = await fetchDeployStatus(repoWithOwner, sha);
    deployLinksCache.set(sha, links);
    return deploy;
  }, deployCache);
}

function deployLinksForSha(sha) {
  return deployLinksCache.get(sha) ?? NO_LINKS;
}

// A repo counts as "tracked" only once a real, observed deployment state comes back.
// null (per-sha 404: repo untracked OR that commit not yet ingested) and the all-"unknown"
// sentinel (API unreachable / off-VPN) are NOT evidence of tracking — treating them as such
// would flip a repo to tracked on a single transient failure and never unflip.
export function deployStateIsTracked(deploy) {
  if (!deploy) return false;
  return Object.values(deploy).some((v) => v !== "none" && v !== "unknown");
}

// Client + server share this gate: hide dots when there's nothing to show. No deploy
// object (null 404 / not enriched yet) hides. An all-"none" or all-"unknown" result hides
// for untracked repos — both mean no real deployment state has been observed. For tracked
// repos, all-"none" still shows (PR is waiting to start deploying) and all-"unknown" shows
// (API temporarily unreachable, but we know the repo deploys).
export function shouldShowDeployDots(deploy, repoTracked) {
  if (!deploy) return false;
  if (!repoTracked && !deployStateIsTracked(deploy)) return false;
  return true;
}

// Cache-aware resolution: a terminal (fully settled) SHA is served from cache and never
// re-fetched; in-progress/unknown results self-heal by re-fetching on the next poll.
export async function resolveDeploy(sha, fetcher, cache = deployCache) {
  const cached = cache.get(sha);
  if (cached && isTerminalDeploy(cached.deploy)) return cached.deploy;

  const deploy = await fetcher();
  if (isTerminalDeploy(deploy)) cache.set(sha, { deploy, fetchedAt: Date.now() });
  return deploy;
}

// Terminal when no environment is still settling: "deploying" (in_progress) and
// "unknown" are the only non-terminal states. A repo that only deploys to prod
// ({prod:"deployed", stage:"none", demo:"none"}) is terminal so the cache engages.
// null (per-sha 404) is also terminal — cached per-sha so it never re-fetches that commit,
// but it does NOT poison other SHAs of the same repo (a commit merely not-yet-ingested 404s
// too, so the negative cache must stay sha-scoped, not repo-scoped).
const NON_TERMINAL_DEPLOY_STATES = new Set(["in_progress", "unknown"]);
export function isTerminalDeploy(deploy) {
  if (deploy === null) return true;
  return !NON_TERMINAL_DEPLOY_STATES.has(deploy.prod)
    && !NON_TERMINAL_DEPLOY_STATES.has(deploy.stage)
    && !NON_TERMINAL_DEPLOY_STATES.has(deploy.demo);
}

const NO_LINKS = { prod: null, stage: null, demo: null };

// Returns { deploy, links } — links carries a Buildkite build URL per environment (or null),
// derived from the same deployments[] payload as deploy. Kept as a sibling field, never
// merged into `deploy` itself: deployStateIsTracked() does Object.values(deploy).some(...)
// over exactly {prod,stage,demo}, so any extra key there would always count as "tracked".
async function fetchDeployStatus(repoWithOwner, sha) {
  const url = `${deployStatusBase}/v2/commits/repo/${repoWithOwner}/sha/${sha}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let json;
    try {
      const res = await fetch(url, { signal: controller.signal });
      // this sha isn't in the deploy-status API (untracked repo or not-yet-ingested commit)
      if (res.status === 404) return { deploy: null, links: NO_LINKS };
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      json = await res.json();
    } finally {
      clearTimeout(timer);
    }
    const deployments = json?.data?.deployments;
    return { deploy: parseDeployments(deployments), links: parseDeployLinks(deployments) };
  } catch {
    // Unreachable / network error / bad response → gray "unknown", not cached as terminal.
    return { deploy: { prod: "unknown", stage: "unknown", demo: "unknown" }, links: NO_LINKS };
  }
}

// Groups deployments[] by environment, keeping only the most recent entry per environment.
// The API can return multiple entries for the same environment (e.g. a failed deploy
// followed by a retry) with no guaranteed chronological array order, so entries are picked
// by started_at (falling back to finished_at) rather than trusting array order — otherwise
// a stale/failed entry landing later in the array can overwrite a genuinely newer one.
// Shared by parseDeployments (deploy state) and parseDeployLinks (Buildkite build links).
function latestDeploymentsByEnv(deployments) {
  const latest = new Map(); // key -> { ts, entry }
  if (!Array.isArray(deployments)) return latest;
  for (const d of deployments) {
    const key = DEPLOY_ENV_KEYS[d?.environment];
    if (!key) continue;
    const ts = new Date(d?.started_at || d?.finished_at || 0).getTime();
    const prev = latest.get(key);
    if (!prev || ts >= prev.ts) latest.set(key, { ts, entry: d });
  }
  return latest;
}

// Parse the deploy-status API's deployments[] into { prod, stage, demo }. Missing env → "none".
export function parseDeployments(deployments) {
  const deploy = { prod: "none", stage: "none", demo: "none" };
  for (const [key, { entry }] of latestDeploymentsByEnv(deployments)) {
    deploy[key] = deployStateToIndicator(entry.state);
  }
  return deploy;
}

// Parses a Buildkite execution_ref URN (urn:buildkite:build:<org>:<pipeline>:<number>) into
// a clickable build URL. Returns null for a missing ref, a non-Buildkite ref (some other CI
// system), or anything that doesn't match the expected shape.
export function buildkiteUrlFromExecutionRef(ref) {
  if (typeof ref !== "string") return null;
  const m = ref.match(/^urn:buildkite:build:([^:]+):([^:]+):(\d+)$/);
  if (!m) return null;
  const [, org, pipeline, number] = m;
  return `https://buildkite.com/${org}/${pipeline}/builds/${number}`;
}

// Parse the deploy-status API's deployments[] into { prod, stage, demo } Buildkite build
// links (or null per environment when there's no deploy yet, or the deploy didn't run on
// Buildkite). Mirrors parseDeployments' "most recent per environment" selection.
export function parseDeployLinks(deployments) {
  const links = { prod: null, stage: null, demo: null };
  for (const [key, { entry }] of latestDeploymentsByEnv(deployments)) {
    links[key] = buildkiteUrlFromExecutionRef(entry.execution_ref);
  }
  return links;
}

// GitHub caps the execution resources a single GraphQL request may consume, and the cost
// tracks the nested per-PR fan-out (commits -> statusCheckRollup -> contexts, plus the
// timelineItems ready-for-review lookup) times the number of rows *returned* — not how
// many results the search matched. Measured against the broad review-requested search
// (pre-timelineItems): 50 rows is reliable, the failure cliff starts around 75, and 100
// rows fails every time (reproduces identically running `gh api graphql` by hand, outside
// this app). timelineItems(last: 1) adds a second nested connection per row but doesn't
// fan out further itself, and 50/100-row fetches have held up fine in practice since it
// was added — re-verify against a real broad search if this constant ever needs raising.
// So every search pages at 50, regardless of expected size — paging short-circuits on
// `hasNextPage: false`, so a small result set still costs one request and no search is
// left sitting past the cliff.
const SEARCH_PAGE_SIZE = 50;
// Two pages preserves the 100-row ceiling the single-request version had.
const MAX_SEARCH_PAGES = 2;

// Depending on which layer gives up first, an over-budget request comes back either as a
// raw gateway error or as a structured resource-limit error in the GraphQL response body.
// Retry a couple of times before letting poll()'s allSettled fallback (see settlePollResults)
// absorb it as stale data. Only these are retried — anything else (auth, malformed query)
// should surface immediately rather than being masked for 6+ seconds. Note that retrying is
// insurance for a genuinely transient blip only: at an over-budget query shape the failure
// is deterministic, so keeping every request under budget is what actually fixes it.
export const RETRYABLE_ERROR = /HTTP 50[234]|Resource limits for this query exceeded/i;

async function fetchPrSearchPage(query, { first, after = null }, attempts = 3) {
  const args = ["api", "graphql", "-F", `query=${PR_QUERY}`, "-F", `q=${query}`, "-F", `n=${first}`];
  if (after) args.push("-F", `after=${after}`);

  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
    try {
      const { stdout } = await execFileAsync("gh", args, { timeout: 30000 });
      const search = JSON.parse(stdout).data.search;
      return { nodes: search.nodes || [], pageInfo: search.pageInfo };
    } catch (err) {
      const match = err.message.match(RETRYABLE_ERROR);
      if (!match || attempt === attempts - 1) throw err;
      console.error(`[pulls] graphql ${match[0]}, retrying (attempt ${attempt + 2}/${attempts})...`);
    }
  }
}

// Walks up to `maxPages` search pages via `fetchPage(after) -> { nodes, pageInfo }`,
// stopping early once GitHub reports no next page. Dedupes by PR url: the underlying
// result set shifts while we page through it (observed drifting 365 -> 362 mid-session),
// and that cursor drift can hand back a PR that already appeared on an earlier page.
export async function collectSearchPages(fetchPage, maxPages = MAX_SEARCH_PAGES) {
  const nodes = [];
  const seen = new Set();
  let after = null;

  for (let page = 0; page < maxPages; page++) {
    const { nodes: pageNodes = [], pageInfo } = await fetchPage(after);
    for (const node of pageNodes) {
      const key = node?.url;
      if (key) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      nodes.push(node);
    }
    if (!pageInfo?.hasNextPage || !pageInfo.endCursor) break;
    after = pageInfo.endCursor;
  }

  return nodes;
}

function fetchPrNodes(query) {
  return collectSearchPages((after) => fetchPrSearchPage(query, { first: SEARCH_PAGE_SIZE, after }));
}

// Combines result sets from several queries, keeping the first occurrence of each PR
// (keyed by repository + number) so one both authored by and assigned to me shows once.
export function mergeSearchNodes(nodeLists) {
  const seen = new Set();
  const merged = [];
  for (const nodes of nodeLists) {
    for (const node of nodes) {
      const key = `${node?.repository?.nameWithOwner}#${node?.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(node);
    }
  }
  return merged;
}

// Accepts one query or several. Several queries all have to succeed: a partial result
// would silently drop PRs, so any failure rejects and settlePollResults keeps the
// last-known data for this list instead.
async function searchPrs(queries, filter, sortFn) {
  const list = Array.isArray(queries) ? queries : [queries];
  for (const query of list) console.log(`[pulls] polling: ${query}`);
  const nodes = mergeSearchNodes(await Promise.all(list.map(fetchPrNodes)));
  console.log(`[pulls] got ${nodes.length} results`);

  const orgFilter = cfg.orgFilter;
  const entries = [];

  for (const node of nodes) {
    const repo = node.repository.nameWithOwner;
    if (orgFilter && !orgFilter.includes(repo.split("/")[0])) continue;
    const pr = summarize(node, { ignoredChecks: cfg.ignoredChecks });
    if (!filter(pr)) continue;
    entries.push([repo.split("/")[1], pr]);
  }

  return groupByRepo(entries, sortFn);
}

export function summarize(node, { ignoredChecks = [] } = {}) {
  const checks = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes || [];
  const trunk = trunkQueueState(checks);
  const status = prStatus(node, trunk);
  const ciChecks = checks.filter((c) => !isTrunkQueueCheck(c));
  const ci = ciStatus(ciChecks, ignoredChecks);
  return {
    number: node.number,
    title: node.title,
    branch: node.headRefName,
    ...stackInfo(node),
    url: node.url,
    createdAt: node.createdAt,
    readyForReviewAt: node.timelineItems?.nodes?.[0]?.createdAt || null,
    mergedAt: node.mergedAt,
    mergeCommitOid: node.mergeCommit?.oid || null,
    repoWithOwner: node.repository?.nameWithOwner || "",
    isDraft: node.isDraft,
    // An ignored gate can still block the merge, so readiness looks at every check.
    mergeable: isMergeable(node, { status, ci: ciStatus(ciChecks) }),
    author: node.author?.login || "",
    status,
    ci,
    reviewers: summarizeReviewers(node, { viewerLogin }),
    ...reviewRequestState(node, viewerLogin),
  };
}

// `stack` is the PR's slot in a native GitHub stack, and `stack.base` the branch the whole
// stack merges into (a layer's own base is usually the layer below it). `offBase` is the
// base branch of a PR that targets something other than the repo's default branch without
// being in a stack, so it reads as a branch someone stacked by hand and should either be
// stacked properly or retargeted. Missing default-branch data never flags a PR.
export function stackInfo(node) {
  const position = node.stackEntry?.position;
  if (Number.isInteger(position)) {
    const { id = null, size = null, baseRefName: base = null } = node.stack ?? {};
    return { stack: { id, position, size, base }, offBase: null };
  }
  const base = node.baseRefName;
  const defaultBranch = node.repository?.defaultBranchRef?.name;
  const offBase = base && defaultBranch && base !== defaultBranch ? base : null;
  return { stack: null, offBase };
}

// Whether the PR itself still lists the viewer as a requested reviewer (a team request
// doesn't count), and whether the viewer has submitted a review. With no viewer login, or
// a request list cut off before the viewer could appear in it, the PR is treated as still
// requested, so missing data never hides it from the Reviews tab.
export function reviewRequestState(node, viewerLogin) {
  const viewer = viewerLogin?.toLowerCase();
  if (!viewer) return { requestedOfMe: true, reviewedByMe: false };
  const requests = node.reviewRequests?.nodes || [];
  const truncated = (node.reviewRequests?.totalCount ?? 0) > requests.length;
  const requestedOfMe = truncated || requests.some(({ requestedReviewer: r }) =>
    r?.__typename === "User" && r.login?.toLowerCase() === viewer);
  const reviewedByMe = (node.latestReviews?.nodes || []).some((r) => r.author?.login?.toLowerCase() === viewer);
  return { requestedOfMe, reviewedByMe };
}

// Ready-to-merge mirrors prIsReady in pulls.client.js so the top of the Mine tab
// matches the green badge pill. Drafts sink below everything, even with failing CI.
const PRIORITY = { ready: 0, queue_failed: 1, queued: 2, approved: 3, comments: 4, failing: 5, open: 6, draft: 7 };
export function prPriority(pr) {
  if (pr.status === "draft") return PRIORITY.draft;
  if (pr.mergeable && pr.status !== "queued" && pr.status !== "queue_failed") return PRIORITY.ready;
  if (pr.ci === "failing" && pr.status !== "approved" && pr.status !== "comments" && pr.status !== "queue_failed") return PRIORITY.failing;
  return PRIORITY[pr.status] ?? PRIORITY.draft;
}

const CI_ORDER = { passing: 0, running: 1, none: 2, failing: 3 };
function reviewPriority(pr) { return CI_ORDER[pr.ci] ?? 2; }

// Merged PRs are sorted newest-first (most recent merge on top).
function mergedPriority(pr) { return -new Date(pr.mergedAt || 0).getTime(); }

// Some repos drive their merge queue via the Trunk.io GitHub App (app slug
// trunk-io) with a check named "Trunk Merge Queue (…)" instead of GitHub's native
// merge queue, so node.isInMergeQueue never fires for them.
// The check is absent until a PR is submitted, then non-terminal while queued,
// then COMPLETED/SUCCESS on merge or COMPLETED/FAILURE (etc.) if it fails in queue.
export function isTrunkQueueCheck(check) {
  return check?.checkSuite?.app?.slug === "trunk-io"
    && typeof check?.name === "string"
    && check.name.startsWith("Trunk Merge Queue");
}

// Reads the Trunk merge-queue check state: null (not submitted), "queued"
// (present, non-terminal), or "failed" (COMPLETED with a non-success conclusion).
export function trunkQueueState(checks) {
  const check = (checks || []).find(isTrunkQueueCheck);
  if (!check) return null;
  if (check.status !== "COMPLETED") return "queued";
  return check.conclusion === "SUCCESS" ? null : "failed";
}

// Timestamp a PR's age is measured from: when it was marked ready for review,
// or createdAt for a PR that was never a draft. Shared by slaLevel (coloring)
// and sortPrsByPriority (the age tiebreaker), so the two always agree on "how
// old is this PR". Infinity when neither date is present, so such a PR (should
// never happen in practice) sorts last rather than crashing the comparator.
export function prSinceTimestamp(pr) {
  const since = pr.readyForReviewAt || pr.createdAt;
  return since ? new Date(since).getTime() : Infinity;
}

// SLA coloring threshold, keyed by fraction of slaDays elapsed since the PR was
// last marked ready for review (or created, if never a draft). Drafts and PRs
// with no slaDays configured are never colored.
export function slaLevel(pr, slaDays, now = Date.now()) {
  if (slaDays == null || pr.isDraft || pr.mergedAt) return null;
  const since = prSinceTimestamp(pr);
  if (!Number.isFinite(since)) return null;
  if (slaDays <= 0) return "red";
  const pct = (now - since) / (slaDays * 24 * 60 * 60 * 1000);
  if (pct >= 1) return "red";
  if (pct >= 0.75) return "orange";
  if (pct >= 0.5) return "yellow";
  return null;
}

// Sorts by the caller's priority function first (status buckets in Mine, CI
// state in Reviews), then breaks ties within the same bucket by age, oldest
// first. Mutates and returns `prs`, mirroring Array#sort.
export function sortPrsByPriority(prs, sortFn) {
  return prs.sort((a, b) => sortFn(a) - sortFn(b) || prSinceTimestamp(a) - prSinceTimestamp(b));
}

// HAS_HOOKS is CLEAN plus pre-receive hooks. The BLOCKED path covers repos behind a Trunk
// queue, where GitHub reports BLOCKED until the PR is submitted to the queue.
export function isMergeable(node, { status = null, ci = null } = {}) {
  if (node.merged || node.mergedAt || node.isDraft || node.isInMergeQueue) return false;
  if (status === "queued" || status === "queue_failed") return false;
  if (node.mergeStateStatus === "CLEAN" || node.mergeStateStatus === "HAS_HOOKS") return true;
  return node.mergeStateStatus === "BLOCKED" && node.reviewDecision === "APPROVED" && ci === "passing";
}

export function prStatus(node, trunk = null) {
  if (node.merged || node.mergedAt) return "merged";
  if (node.isDraft) return "draft";
  if (node.isInMergeQueue || trunk === "queued") return "queued";
  if (trunk === "failed") return "queue_failed";
  if (node.reviewDecision === "APPROVED") return "approved";
  if ((node.latestReviews?.totalCount || 0) > 0) return "comments";
  return "open";
}

// A reviewer is a bot only when GitHub says so (GraphQL __typename "Bot"); login
// heuristics are deliberately not used.
export function isBotActor(actor) {
  return actor?.__typename === "Bot";
}

// Splits review activity into human and bot groups. `latestReviews` is already one
// entry per reviewer. The viewer's own activity and threads started by the PR author
// are excluded: neither is feedback the reader still has to act on. A thread belongs to
// whoever wrote its first comment. `threadsSeen` counts a group's fetched threads, resolved
// or not, so the client knows which group a truncated thread list could still hide
// unresolved ones for. `blockingThreads` counts the unresolved ones whose author has not
// approved.
export function summarizeReviewers(node, { viewerLogin = null } = {}) {
  const groups = {
    human: { approved: [], blocked: [], unresolvedThreads: 0, threadsSeen: 0 },
    bot: { approved: [], blocked: [], unresolvedThreads: 0, threadsSeen: 0 },
  };
  const viewer = viewerLogin?.toLowerCase() ?? null;
  const prAuthor = node.author?.login?.toLowerCase() ?? null;
  const groupFor = (actor) => (isBotActor(actor) ? groups.bot : groups.human);
  const approvers = new Set();
  let blockingThreads = 0;

  for (const review of node.latestReviews?.nodes || []) {
    const login = review.author?.login;
    if (!login || login.toLowerCase() === viewer) continue;
    const group = groupFor(review.author);
    if (review.state === "APPROVED") {
      group.approved.push(login);
      approvers.add(login.toLowerCase());
    } else if (review.state === "CHANGES_REQUESTED") group.blocked.push(login);
  }

  for (const t of node.reviewThreads?.nodes || []) {
    const author = t.comments?.nodes?.[0]?.author;
    const login = author?.login?.toLowerCase();
    if (!login || login === viewer || login === prAuthor) continue;
    const group = groupFor(author);
    group.threadsSeen++;
    if (t.isResolved) continue;
    group.unresolvedThreads++;
    if (!approvers.has(login)) blockingThreads++;
  }

  return { ...groups, blockingThreads, threadsTruncated: node.reviewThreads?.pageInfo?.hasPreviousPage === true };
}

// Display text for the unresolved-thread count: capped at one digit, and marked when
// the thread fetch itself was cut off so the real number may be higher.
export function formatThreadCount(count, truncated) {
  if (count > 9) return "9+";
  return truncated ? `${count}+` : String(count);
}

export function ciStatus(checks, ignoredChecks = []) {
  const ignored = new Set(ignoredChecks);
  const meaningful = checks.filter((c) =>
    !ignored.has(c.name ?? c.context) && c.conclusion !== "SKIPPED" && c.conclusion !== "NEUTRAL" && c.state !== "EXPECTED"
  );
  if (meaningful.length === 0) return "none";
  const hasIncomplete = meaningful.some((c) => c.status === "IN_PROGRESS" || c.status === "QUEUED" || c.state === "PENDING");
  if (hasIncomplete) return "running";
  const hasFailing = meaningful.some((c) =>
    c.conclusion === "FAILURE" || c.conclusion === "TIMED_OUT" || c.state === "FAILURE" || c.state === "ERROR"
  );
  if (hasFailing) return "failing";
  return "passing";
}

const tab = {
  enabled: false,
  available: false,
  hint: null,
  get data() { return data; },
  init,
};

export default tab;
