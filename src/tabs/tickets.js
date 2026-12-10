// src/tabs/tickets.js — Tab module: Jira ticket integration
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { join } from "node:path";
import { homedir } from "node:os";
import { startPolling } from "../utils.js";
import { RunlayerMcpClient } from "../runlayer-mcp.js";

const execFileAsync = promisify(execFile);
const HOME = homedir();
const DEFAULT_JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY status ASC";
const FIELDS = ["summary", "status", "issuetype", "parent"];
const PAGE_LIMIT = 100;
const RETRY_ATTEMPTS = 3;
const RETRY_DELAY_MS = 5000;
// Ceiling on what one poll may spend retrying, across every page. Without it a 20-page
// walk could burn 20 x (3 x 30s transport timeout + 2 x 5s wait) and outlast several
// poll intervals, and startPolling()'s inFlight guard turns that into a frozen tab —
// every scheduled tick *and* every manual refresh no-ops until the walk finishes.
const RETRY_BUDGET_MS = 90000;
const RAW_ERROR_MAX = 300;
// Retry only genuinely transient failures, mirroring pulls.js. Rate limits, malformed JQL
// and a missing tool are deterministic: retrying wastes a poll, and retrying a rate-limited
// call actively makes that condition worse.
export const RETRYABLE_ERROR = /timeout|ETIMEDOUT|ESOCKETTIMEDOUT|ECONNRESET|EPIPE|context deadline exceeded|HTTP 50[0-9]/i;
const MCPPROXY_PAGE_SIZE = 3; // small enough to stay under mcpproxy's ~19KB truncation limit

export const defaults = {
  enabled: true,
  jql: null,
  excludeProjects: null,
  pillStatuses: "Backlog, Acceptance",
  sweepProject: null,
  sweepMergedStatus: "Done",
  sweepLabel: null,
  sweepRequireAcceptance: false,
  runlayerUrl: null,
  runlayerUserApiKey: null,
};

// Shared detected state — transport-specific state lives inside each transport's closure
const detected = {
  cloudId: null,
  jiraSite: null,
  jql: DEFAULT_JQL,
  transport: null,
};

let resolvedCfg = { ...defaults };
let data = [];

// --- Init & Polling ---

async function init(tabConfig, onUpdate) {
  resolvedCfg = { ...defaults, ...tabConfig };
  tab.pillStatuses = parsePillStatuses(resolvedCfg.pillStatuses);
  tab.enabled = resolvedCfg.enabled;
  if (!tab.enabled) return;
  const baseJql = resolvedCfg.jql || DEFAULT_JQL;
  detected.jql = applyExcludeProjects(baseJql, resolvedCfg.excludeProjects);
  tab.refresh = await startPolling("Tickets", poll, onUpdate, 3 * 60 * 1000);
}

async function poll() {
  if (!detected.transport) {
    await detect();
    if (!detected.transport) throw new Error("Jira transport not available");
  }

  const { cloudId, jiraSite, jql } = detected;
  console.log(`[tickets] polling via ${detected.transport.name}`);

  try {
    const issues = await paginateIssues(cloudId, jql, detected.transport);
    const result = groupByParent(issues, jiraSite);
    if (result.length > 0) data = result;
    tab.hint = null;
  } catch (err) {
    const friendly = friendlyError(err.message);
    tab.hint = friendly;
    // friendlyError() collapses everything timeout-ish into one string; the raw detail is
    // what distinguishes an mcpproxy CLI timeout from an upstream Jira/transport one.
    console.error(`[tickets] fetch error: ${friendly} (raw: ${rawErrorDetail(err)})`);
    if (isTransportError(err.message)) detected.transport = null;
    throw err;
  }
}

// --- Transport detection ---
// Tries each transport in order; first one that detects successfully wins.

async function detect() {
  const transports = [mcpproxyTransport, runlayerTransport];
  for (const t of transports) {
    const result = await t.detect(resolvedCfg);
    if (result) {
      detected.transport = t;
      detected.cloudId = result.cloudId;
      detected.jiraSite = result.jiraSite.replace(/\/$/, "");
      tab.available = true;
      tab.hint = null;
      return true;
    }
  }
  tab.hint = "No Jira transport available. Install mcpproxy with a Jira upstream, or add a Jira Runlayer MCP server via 'claude mcp add --transport http' and set runlayerUserApiKey in config.json.";
  return false;
}

// --- Shared pagination ---
// Each transport implements searchIssues(cloudId, jql, fields, maxResults, pageToken)
// => { issues, isLast, nextPageToken }. This loop is transport-agnostic and resumes via
// the API's own nextPageToken rather than a hand-rolled cursor (see paginateIssues).

function stripOrderBy(jql) {
  return jql.replace(/\s+ORDER\s+BY\s+.+$/i, "").trim();
}

// Injects an `AND project NOT IN (...)` clause from a comma-separated list of
// project keys. The clause is placed *before* any ORDER BY so it survives
// stripOrderBy() during keyset pagination — appending it after ORDER BY would
// let stripOrderBy() eat the filter and silently show excluded tickets again.
// Assumes the base JQL is AND-joined at the top level; not safe to combine with
// a custom OR-joined jql.
export function applyExcludeProjects(jql, excludeProjects) {
  if (!excludeProjects) return jql;
  const keys = excludeProjects.split(",").map((k) => k.trim()).filter(Boolean);
  if (keys.length === 0) return jql;
  const notIn = keys.map((k) => `"${k}"`).join(", ");
  const orderMatch = jql.match(/\s+ORDER\s+BY\s+.+$/i);
  const where = orderMatch ? jql.slice(0, orderMatch.index) : jql;
  const order = orderMatch ? orderMatch[0] : "";
  return `${where} AND project NOT IN (${notIn})${order}`;
}

// Statuses that get an opt-in filter pill instead of appearing in the default view. The
// client matches them case-insensitively against what Jira returns, so a name no ticket
// carries simply never renders.
export function parsePillStatuses(pillStatuses) {
  if (!pillStatuses) return [];
  const seen = new Set();
  const out = [];
  for (const name of String(pillStatuses).split(",").map((s) => s.trim()).filter(Boolean)) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// Resumes pagination via the search API's own nextPageToken rather than a hand-rolled
// `key > lastKey` cursor. That cursor looked safe (ORDER BY key ASC sorts alphabetically
// by project prefix) but Jira's `key >` comparison evaluates against the issue's internal
// numeric ID, not the alphabetical key string — so crossing from one project's keys to the
// next (e.g. "PO-1773" -> "USPGIA-1169", alphabetically later but a lower internal ID)
// silently matched zero issues and pagination reported isLast, permanently truncating any
// JQL that spans more than one project. The API-issued token has no such assumption.
export async function paginateIssues(cloudId, jql, transport, { attempts = RETRY_ATTEMPTS, retryDelayMs = RETRY_DELAY_MS, budgetMs = RETRY_BUDGET_MS } = {}) {
  const pagedJql = `${stripOrderBy(jql)} ORDER BY key ASC`;
  const allIssues = [];
  let pageToken = null;
  const pageSize = transport.pageSize ?? 50;
  const retryDeadline = Date.now() + budgetMs;

  for (let page = 0; page < 20 && allIssues.length < PAGE_LIMIT; page++) {
    const { issues, isLast, nextPageToken } = await fetchPage(
      transport, cloudId, pagedJql, pageSize, pageToken, { attempts, retryDelayMs, retryDeadline },
    );
    allIssues.push(...issues);
    if (isLast || issues.length === 0 || !nextPageToken) break;
    pageToken = nextPageToken;
  }
  return allIssues;
}

// Retries the same pageToken so a recovered attempt resumes exactly where it left off,
// keeping already-collected issues intact. Anything outside RETRYABLE_ERROR — including
// the transport errors (missing binary, refused connection, 401/403) that poll() needs in
// order to null out detected.transport and re-detect — surfaces on the first attempt.
async function fetchPage(transport, cloudId, jql, pageSize, pageToken, { attempts, retryDelayMs, retryDeadline }) {
  // Always make at least one attempt: a non-positive `attempts` would otherwise skip the
  // loop entirely and resolve undefined, which surfaces at the caller's destructure as a
  // TypeError instead of the transport's own error.
  const maxAttempts = Math.max(1, attempts);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0 && retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
    try {
      return await transport.searchIssues(cloudId, jql, FIELDS, pageSize, pageToken);
    } catch (err) {
      const match = String(err?.message ?? err).match(RETRYABLE_ERROR);
      if (!match || attempt === maxAttempts - 1) throw err;
      if (Date.now() >= retryDeadline) {
        console.warn(`[tickets] retry budget spent, giving up on this poll: ${rawErrorDetail(err)}`);
        throw err;
      }
      // Log recovered attempts too — a silent retry would erase the only evidence of
      // what is actually timing out, which is the whole point of capturing the raw error.
      console.warn(`[tickets] page fetch failed (attempt ${attempt + 1}/${maxAttempts}), retrying: ${rawErrorDetail(err)}`);
    }
  }
}

// --- mcpproxy transport ---
// Uses the mcpproxy CLI to proxy MCP calls to a locally-running Jira MCP server.
// Handles mcpproxy's Go map response format and ~19KB truncation limit.

const mcpproxyTransport = (() => {
  let mcpTool = null;

  return {
    name: "mcpproxy",
    pageSize: MCPPROXY_PAGE_SIZE,

    async detect(_cfg) {
      try {
        const server = await findMcpProxyJiraServer();
        if (!server) return null;
        const { cloudId, jiraSite } = await fetchCloudInfoViaMcpProxy(server.name);
        mcpTool = `${server.name}:searchJiraIssuesUsingJql`;
        console.log(`Config: tickets enabled via mcpproxy (${jiraSite})`);
        return { cloudId, jiraSite };
      } catch {
        return null;
      }
    },

    async searchIssues(cloudId, jql, fields, maxResults, pageToken) {
      const args = { cloudId, jql, fields, maxResults };
      if (pageToken) args.nextPageToken = pageToken;
      const { stdout } = await execFileAsync(
        "mcpproxy",
        ["call", "tool-read", "-t", mcpTool, "-j", JSON.stringify(args), "-o", "json"],
        { timeout: 30000, maxBuffer: 1024 * 1024 },
      );
      const jsonStart = stdout.indexOf("{");
      if (jsonStart === -1) return { issues: [], isLast: true };
      const raw = JSON.parse(stdout.slice(jsonStart));
      const textContent = raw?.content?.[0]?.text;
      if (!textContent) return { issues: [], isLast: true };
      return parseGoMapPage(textContent);
    },
  };
})();

async function findMcpProxyJiraServer() {
  const { stdout } = await execFileAsync("mcpproxy", ["upstream", "list", "--json"], { timeout: 5000 });
  const servers = JSON.parse(stdout);
  return servers.find((s) => /jira/i.test(s.name) && s.health?.level === "healthy");
}

async function fetchCloudInfoViaMcpProxy(serverName) {
  const tool = `${serverName}:getAccessibleAtlassianResources`;
  let lastErr;
  for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    try {
      const { stdout } = await execFileAsync(
        "mcpproxy",
        ["call", "tool-read", "-t", tool, "-j", "{}", "-o", "json"],
        { timeout: 10000 },
      );
      const resources = unwrapMcpProxyResponse(stdout);
      if (!resources.length) throw new Error("No accessible Atlassian resources found");
      return { cloudId: resources[0].id, jiraSite: resources[0].url };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

// --- Runlayer transport ---
// HTTP-based MCP client. Requires explicit runlayerUrl + runlayerApiKey config.

const runlayerTransport = (() => {
  let client = null;

  return {
    name: "runlayer",
    pageSize: 100,

    async detect(cfg) {
      const url = cfg.runlayerUrl || findRunlayerJiraUrl();
      const apiKey = cfg.runlayerUserApiKey || process.env.RUNLAYER_USER_KEY;

      if (!url) return null;
      if (!apiKey) {
        tab.hint = "Runlayer Jira MCP detected but no API key found. Set runlayerUserApiKey in config.json or set RUNLAYER_USER_KEY env var.";
        return null;
      }

      try {
        client = new RunlayerMcpClient(url, apiKey);
        await client.initialize();
        const { cloudId, jiraSite } = await fetchCloudInfoViaRunlayer(client);
        console.log(`Config: tickets enabled via Runlayer (${jiraSite})`);
        return { cloudId, jiraSite };
      } catch (err) {
        tab.hint = `Runlayer Jira connection failed: ${friendlyError(err.message)}`;
        return null;
      }
    },

    async searchIssues(cloudId, jql, fields, maxResults, pageToken) {
      const args = { cloudId, jql, fields, maxResults };
      if (pageToken) args.nextPageToken = pageToken;
      const result = await client.callTool("searchJiraIssuesUsingJql", args);
      const textContent = result?.content?.[0]?.text;
      if (!textContent) return { issues: [], isLast: true };
      try {
        const parsed = JSON.parse(textContent);
        const issues = parsed.issues || [];
        // Derive isLast from explicit field or standard Jira pagination fields (total/startAt/maxResults)
        const isLast = parsed.isLast !== undefined
          ? parsed.isLast !== false
          : (parsed.startAt ?? 0) + issues.length >= (parsed.total ?? issues.length);
        return { issues, isLast, nextPageToken: parsed.nextPageToken };
      } catch {
        return { issues: extractIssuesFromCleanJson(textContent), isLast: true };
      }
    },
  };
})();

async function fetchCloudInfoViaRunlayer(rl) {
  const result = await rl.callTool("getAccessibleAtlassianResources", {});
  const textContent = result?.content?.[0]?.text;
  if (!textContent) throw new Error("Empty response from getAccessibleAtlassianResources");
  const resources = JSON.parse(textContent);
  if (!Array.isArray(resources) || !resources.length) throw new Error("No accessible Atlassian resources found");
  return { cloudId: resources[0].id, jiraSite: resources[0].url };
}

// --- Runlayer URL auto-detection ---
// Reads ~/.claude.json and finds any HTTP MCP server added via `claude mcp add --transport http`
// whose URL points to Runlayer and whose name suggests Jira/Atlassian/Confluence.

function findRunlayerJiraUrl() {
  try {
    const raw = readFileSync(join(HOME, ".claude.json"), "utf-8");
    const servers = JSON.parse(raw).mcpServers || {};
    for (const [name, cfg] of Object.entries(servers)) {
      const url = cfg.url || "";
      if (url.includes("runlayer.com") && /jira|atlassian|confluence/i.test(name)) {
        return url;
      }
    }
  } catch { /* no claude config or parse error */ }
  return null;
}

// --- Shared helpers ---

function isTransportError(msg) {
  return msg.includes("ENOENT") || msg.includes("ECONNREFUSED")
    || msg.includes("HTTP 401") || msg.includes("HTTP 403");
}

// Both execFile-based transports reject with Node's `Command failed: <argv>\n<stderr>`
// shape, where the argv echo alone can exceed the cap and the cause is entirely in the
// stderr below it — so drop that line and keep the rest, collapsed onto one log line.
// code/killed/signal come along because they are what separates our own execFile timeout
// (killed=true signal=SIGTERM) from an upstream one, which is the whole ambiguity here.
function rawErrorDetail(err) {
  const message = String(err?.message ?? err ?? "");
  const body = message.replace(/^Command failed:.*(?:\n|$)/, "") || message;
  const detail = body.replace(/\s*\n\s*/g, " | ").trim() || "no detail";
  const capped = detail.length > RAW_ERROR_MAX ? `${detail.slice(0, RAW_ERROR_MAX)}…` : detail;
  const flags = [];
  if (err?.code !== undefined && err?.code !== null) flags.push(`code=${err.code}`);
  if (err?.killed) flags.push("killed=true");
  if (err?.signal) flags.push(`signal=${err.signal}`);
  return flags.length ? `${capped} ${flags.join(" ")}` : capped;
}

function friendlyError(raw) {
  if (raw.includes("rate limit")) return "Rate limited — will retry on next poll.";
  if (raw.includes("ENOENT")) return "Jira transport not found. Make sure mcpproxy or jira-cli is installed and in your PATH.";
  if (raw.includes("timeout") || raw.includes("ETIMEDOUT")) return "Connection timed out. Check that your Jira transport is running.";
  if (raw.includes("not found")) return "Jira tools not available on this MCP server.";
  if (raw.includes("HTTP 401")) return "Authentication failed. Check your Runlayer API key.";
  if (raw.includes("HTTP 403")) return "Access denied. Make sure you're using a user API key, not an org key.";
  return "Check that your Jira transport is authenticated and running.";
}

function groupByParent(issues, jiraSite) {
  const groups = new Map();
  const standalone = [];

  for (const issue of issues) {
    const f = issue.fields;
    const ticket = {
      key: issue.key,
      summary: f.summary,
      status: f.status?.name || "Unknown",
      type: f.issuetype?.name || "Task",
      url: `${jiraSite}/browse/${issue.key}`,
    };

    const parent = f.parent;
    if (parent) {
      const parentKey = parent.key;
      if (!groups.has(parentKey)) {
        groups.set(parentKey, {
          key: parentKey,
          summary: parent.fields?.summary || parentKey,
          type: parent.fields?.issuetype?.name || "Story",
          url: `${jiraSite}/browse/${parentKey}`,
          tickets: [],
        });
      }
      groups.get(parentKey).tickets.push(ticket);
    } else {
      standalone.push(ticket);
    }
  }

  const result = [...groups.values()];
  if (standalone.length > 0) {
    result.push({ key: null, summary: "Standalone", type: null, url: null, tickets: standalone });
  }
  return result;
}

// --- mcpproxy response parsing ---
// mcpproxy double-wraps MCP responses with Go map[] serialization.

function unwrapMcpProxyResponse(raw) {
  let text = raw;
  for (let i = 0; i < 5; i++) {
    const arrayStart = text.indexOf("[{");
    if (arrayStart >= 0) {
      try {
        const arr = JSON.parse(text.slice(arrayStart));
        if (Array.isArray(arr) && arr[0]?.id) return arr;
      } catch { /* not a complete array at this level */ }
    }
    const jsonStart = text.indexOf("{");
    if (jsonStart >= 0) {
      try {
        const obj = JSON.parse(text.slice(jsonStart));
        const inner = obj?.content?.[0]?.text;
        if (inner) { text = inner; continue; }
      } catch { /* not valid JSON, try extracting from Go map[] */ }
    }
    const mapMatch = text.match(/map\[text:(\[.+\]|\{.+\})\s+type:text\]/s);
    if (mapMatch) { text = mapMatch[1]; continue; }
    break;
  }
  return [];
}

function unescapeJsonString(escaped) {
  let out = "";
  for (let j = 0; j < escaped.length; j++) {
    if (escaped[j] === "\\" && j + 1 < escaped.length) {
      const next = escaped[j + 1];
      if (next === "n") { out += "\n"; j++; }
      else if (next === '"') { out += '"'; j++; }
      else if (next === "\\") { out += "\\"; j++; }
      else if (next === "t") { out += "\t"; j++; }
      else if (next === "r") { out += "\r"; j++; }
      else { out += escaped[j]; }
    } else {
      out += escaped[j];
    }
  }
  return out;
}

function parseIssueArray(src, arrayStart) {
  const issues = [];
  let depth = 0;
  let objStart = -1;
  for (let k = arrayStart + 1; k < src.length; k++) {
    const ch = src[k];
    if (ch === '"') {
      k++;
      while (k < src.length && src[k] !== '"') {
        if (src[k] === "\\") k++;
        k++;
      }
      continue;
    }
    if (ch === "{") {
      if (depth === 0) objStart = k;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && objStart >= 0) {
        try {
          issues.push(JSON.parse(src.slice(objStart, k + 1)));
        } catch { /* partial object at truncation boundary */ }
        objStart = -1;
      }
    }
  }
  return issues;
}

// nextPageToken is only returned when we got the complete, non-truncated JSON blob — a
// truncated response cuts off before the trailing isLast/nextPageToken keys, so pagination
// has no safe cursor to resume from and simply stops early for this poll (rare in practice:
// MCPPROXY_PAGE_SIZE is deliberately tiny to stay under the truncation limit in the first
// place; the next poll starts over from page 1 regardless).
function parseGoMapPage(text) {
  const TRUNCATION_MARKER = "... [truncated by mcpproxy]";
  const truncIdx = text.indexOf(TRUNCATION_MARKER);
  const wasTruncated = truncIdx !== -1;
  const safeText = wasTruncated ? text.slice(0, truncIdx) : text;

  const goMapPos = safeText.indexOf("text:{");
  if (goMapPos !== -1) {
    const jsonStart = goMapPos + 5;
    const lastBrace = safeText.lastIndexOf("}");
    if (lastBrace > jsonStart) {
      try {
        const parsed = JSON.parse(safeText.slice(jsonStart, lastBrace + 1));
        if (parsed.issues) {
          const isLast = wasTruncated ? false : parsed.isLast !== false;
          return { issues: parsed.issues, isLast, nextPageToken: wasTruncated ? undefined : parsed.nextPageToken };
        }
      } catch { /* fall through */ }
    }
  }
  const issues = parseGoMapIssues(safeText);
  return { issues, isLast: !wasTruncated };
}

function parseGoMapIssues(text) {
  const goMapPos = text.indexOf("text:{");
  if (goMapPos !== -1) {
    const jsonStart = goMapPos + 5;
    const lastBrace = text.lastIndexOf("}");
    if (lastBrace > jsonStart) {
      try {
        const parsed = JSON.parse(text.slice(jsonStart, lastBrace + 1));
        if (parsed.issues) return parsed.issues;
      } catch { /* fall through to legacy parsers */ }
    }
  }

  const marker = '"text":"';
  let pos = text.indexOf(marker);

  if (pos === -1) {
    const issuesIdx = text.indexOf('"issues"');
    if (issuesIdx === -1) return [];
    const arrayStart = text.indexOf("[", issuesIdx);
    if (arrayStart === -1) return [];
    try {
      const objStart = text.lastIndexOf("{", issuesIdx);
      if (objStart !== -1) {
        const parsed = JSON.parse(text.slice(objStart));
        if (parsed.issues) return parsed.issues;
      }
    } catch { /* truncated — fall through to char-by-char */ }
    return parseIssueArray(text, arrayStart);
  }

  while (pos !== -1) {
    const start = pos + marker.length;
    let i = start;
    while (i < text.length) {
      if (text[i] === "\\") { i += 2; continue; }
      if (text[i] === '"') break;
      i++;
    }
    const escaped = text.slice(start, i);
    if (!escaped.includes("issues")) {
      pos = text.indexOf(marker, i + 1);
      continue;
    }

    const unescaped = unescapeJsonString(escaped);

    try {
      const parsed = JSON.parse(unescaped);
      if (parsed.issues) return parsed.issues;
    } catch { /* truncated */ }

    const issuesStart = unescaped.indexOf('"issues"');
    if (issuesStart === -1) return [];
    const arrayStart = unescaped.indexOf("[", issuesStart);
    if (arrayStart === -1) return [];
    return parseIssueArray(unescaped, arrayStart);
  }
  return [];
}

// --- Runlayer response parsing ---

function extractIssuesFromCleanJson(text) {
  const issuesIdx = text.indexOf('"issues"');
  if (issuesIdx === -1) return [];
  const arrayStart = text.indexOf("[", issuesIdx);
  if (arrayStart === -1) return [];
  try {
    const objStart = text.lastIndexOf("{", issuesIdx);
    if (objStart !== -1) {
      const parsed = JSON.parse(text.slice(objStart));
      if (parsed.issues) return parsed.issues;
    }
  } catch { /* fall through to char-by-char */ }
  return parseIssueArray(text, arrayStart);
}

const tab = {
  enabled: false,
  available: false,
  hint: null,
  pillStatuses: [],
  get data() { return data; },
  init,
};

export default tab;
