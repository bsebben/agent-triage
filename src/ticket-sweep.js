// src/ticket-sweep.js — headless ticket-sweep: a read-only preview, then an apply of the moves the user kept
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { cleanEnv } from "./workspace-title.js";

const TIMEOUT_MS = 5 * 60_000;
const PROJECT_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const STATUS_PATTERN = /^[\w .,&/()'-]{1,60}$/;

export const SKILL_COMMAND = "/agent-triage:ticket-sweep";

const READ_TOOLS = [
  "mcp__mcpproxy__retrieve_tools",
  "mcp__mcpproxy__describe_tool",
  "mcp__mcpproxy__call_tool_read",
  "Bash(gh search prs:*)",
  "Bash(gh pr view:*)",
];
const WRITE_TOOLS = ["mcp__mcpproxy__call_tool_write"];

function quote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

function valid(value, pattern) {
  return typeof value === "string" && pattern.test(value.trim());
}

function sweepFlags(config = {}) {
  const flags = [];
  if (valid(config.sweepProject, PROJECT_PATTERN)) {
    flags.push(`--project ${quote(config.sweepProject.trim())}`);
  }
  if (valid(config.sweepMergedStatus, STATUS_PATTERN)) flags.push(`--merged ${quote(config.sweepMergedStatus.trim())}`);
  if (config.sweepRequireAcceptance === true) flags.push("--require-acceptance");
  return flags;
}

export function buildPreviewPrompt(config) {
  return [SKILL_COMMAND, "--mode preview", ...sweepFlags(config)].join(" ");
}

// Moves arrive from the browser, so each field is checked before it reaches a prompt.
export function sanitizeMoves(moves) {
  if (!Array.isArray(moves)) return [];
  const seen = new Set();
  const clean = [];
  for (const m of moves) {
    if (!valid(m?.key, KEY_PATTERN) || !valid(m?.to, STATUS_PATTERN)) continue;
    const key = m.key.trim().toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ key, to: m.to.trim() });
  }
  return clean;
}

export function buildApplyPrompt(moves, config = {}) {
  const parts = [SKILL_COMMAND, "--mode apply", `--moves ${quote(JSON.stringify(moves))}`];
  if (valid(config.sweepLabel, /^[\w.-]{1,40}$/)) parts.push(`--label ${quote(config.sweepLabel.trim())}`);
  return parts.join(" ");
}

// The model may wrap the JSON in prose or a fence, so the last fenced block wins, then the outermost braces.
export function parseResult(text) {
  const raw = String(text || "");
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  for (const candidate of [...fenced.reverse(), raw]) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(candidate.slice(start, end + 1));
    } catch { /* try the next candidate */ }
  }
  return null;
}

function claudeArgs(prompt, tools) {
  return [
    "-p", "--output-format", "json", "--no-session-persistence",
    "--allowedTools", tools.join(","),
    "--", prompt,
  ];
}

const defaultRun = (args) => new Promise((resolve, reject) => {
  execFile("claude", args, { cwd: tmpdir(), env: cleanEnv(), timeout: TIMEOUT_MS, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
    if (err) return reject(new Error((stderr || err.message).trim().split("\n")[0]));
    resolve(stdout);
  });
});

function resultText(stdout) {
  try {
    const envelope = JSON.parse(stdout);
    if (envelope.is_error) throw new Error(String(envelope.result || "the run failed").slice(0, 300));
    return String(envelope.result ?? "");
  } catch (err) {
    if (err instanceof SyntaxError) return stdout;
    throw err;
  }
}

function asList(value) {
  return Array.isArray(value) ? value : [];
}

export function normalizePreview(parsed) {
  return {
    moves: asList(parsed.moves).filter((m) => valid(m?.key, KEY_PATTERN) && valid(m?.to, STATUS_PATTERN)),
    mismatches: asList(parsed.mismatches),
    unmatchedPrs: asList(parsed.unmatchedPrs),
    parentWarnings: asList(parsed.parentWarnings),
    blocked: asList(parsed.blocked).filter((b) => valid(b?.key, KEY_PATTERN)),
  };
}

export function normalizeResults(parsed) {
  return asList(parsed.results)
    .filter((r) => valid(r?.key, KEY_PATTERN))
    .map((r) => ({ key: r.key, to: r.to, ok: r.ok === true, error: r.ok === true ? undefined : String(r.error || "failed") }));
}

export function createSweepJob({ run = defaultRun, now = Date.now } = {}) {
  let job = null;

  const busy = () => job?.phase === "previewing" || job?.phase === "applying";

  async function execute(phase, prompt, tools, onParsed) {
    const current = job;
    try {
      const stdout = await run(claudeArgs(prompt, tools));
      const parsed = parseResult(resultText(stdout));
      if (!parsed) throw new Error("The sweep didn't return a result it could read.");
      if (job === current) onParsed(parsed);
    } catch (err) {
      if (job === current) Object.assign(job, { phase: "error", failedDuring: phase, error: err.message, finishedAt: now() });
    }
  }

  return {
    get: () => job,
    start(config) {
      if (busy()) return { ok: false, error: "A sweep is already running." };
      job = { phase: "previewing", startedAt: now() };
      execute("preview", buildPreviewPrompt(config), READ_TOOLS, (parsed) => {
        Object.assign(job, { phase: "preview", preview: normalizePreview(parsed), finishedAt: now() });
      });
      return { ok: true };
    },
    apply(moves, config) {
      if (busy()) return { ok: false, error: "A sweep is already running." };
      if (job?.phase !== "preview") return { ok: false, error: "There is no preview to apply." };
      const clean = sanitizeMoves(moves);
      if (clean.length === 0) return { ok: false, error: "No moves to apply." };
      job = { ...job, phase: "applying", moves: clean, startedAt: now(), error: undefined };
      execute("apply", buildApplyPrompt(clean, config), [...READ_TOOLS, ...WRITE_TOOLS], (parsed) => {
        Object.assign(job, { phase: "applied", results: normalizeResults(parsed), finishedAt: now() });
      });
      return { ok: true };
    },
    dismiss() {
      if (!busy()) job = null;
    },
  };
}
