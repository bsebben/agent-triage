import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SCRIPT = join(ROOT, "plugins/agent-triage/scripts/mcp-reconnect.sh");
const FIXTURES = join(ROOT, "test/fixtures/mcp-reconnect");

// Behaves like the mcpproxy CLI: `list` shows the "before" file until a restart has happened, then the
// "after" file. Every call is logged so tests can assert exactly what the helper ran.
const STUB = `#!/bin/bash
echo "$*" >> "$STUB_CALLS"
case "$1 $2" in
  "upstream list")
    [ -n "$STUB_LIST_FAILS" ] && { echo "dial unix mcpproxy.sock: connect: no such file" >&2; exit 1; }
    if [ -e "$STUB_RESTARTED" ]; then cat "$STUB_AFTER"; else cat "$STUB_BEFORE"; fi ;;
  "upstream restart")
    touch "$STUB_RESTARTED"
    [ -n "$STUB_RESTART_FAILS" ] && { echo "restart failed: boom" >&2; exit 1; }
    echo "restarted" ;;
  "upstream logs") cat "$STUB_LOGS" ;;
  *) echo "unexpected: $*" >&2; exit 99 ;;
esac
`;

function setup({ before = "list-stuck.json", after = "list-recovered.json", logs = "logs-initialize-failed.txt" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mcp-reconnect-"));
  const bin = join(root, "mcpproxy");
  writeFileSync(bin, STUB);
  chmodSync(bin, 0o755);
  copyFileSync(join(FIXTURES, before), join(root, "before.json"));
  copyFileSync(join(FIXTURES, after), join(root, "after.json"));
  copyFileSync(join(FIXTURES, logs), join(root, "logs.txt"));
  return { root, bin, state: join(root, "state", "mcp-reconnect.tsv"), calls: join(root, "calls.log") };
}

function run(ctx, args = [], env = {}) {
  const r = spawnSync("bash", [SCRIPT, "--wait", "0", ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      MCPPROXY_BIN: ctx.bin,
      MCP_RECONNECT_STATE: ctx.state,
      STUB_CALLS: ctx.calls,
      STUB_RESTARTED: join(ctx.root, "restarted"),
      STUB_BEFORE: join(ctx.root, "before.json"),
      STUB_AFTER: join(ctx.root, "after.json"),
      STUB_LOGS: join(ctx.root, "logs.txt"),
      ...env,
    },
  });
  const out = r.stdout ? JSON.parse(r.stdout) : null;
  return { status: r.status, out, stderr: r.stderr, calls: calls(ctx) };
}

function calls(ctx) {
  return existsSync(ctx.calls) ? readFileSync(ctx.calls, "utf8").trim().split("\n").filter(Boolean) : [];
}

function cleanup(ctx) {
  rmSync(ctx.root, { recursive: true, force: true });
}

const restarts = (c) => c.filter((l) => l.startsWith("upstream restart"));
const byName = (out, name) => out.results.find((r) => r.name === name);

describe("mcp-reconnect", () => {
  it("restarts a header-keyed server stuck in Pending Auth once and reports it reconnected", () => {
    const ctx = setup();
    try {
      const r = run(ctx, ["--server", "ExampleServer"]);
      assert.deepEqual(restarts(r.calls), ["upstream restart --server ExampleServer"]);
      const res = byName(r.out, "ExampleServer");
      assert.equal(res.outcome, "reconnected");
      assert.deepEqual(res.held, { changed: 2, pending: 0, blocked: 0 });
      assert.equal(r.out.retry, true);
      assert.equal(r.status, 0);
    } finally {
      cleanup(ctx);
    }
  });

  it("reports still-failing, with relevant log lines, when the server stays down after the restart", () => {
    const ctx = setup({ after: "list-stuck.json" });
    try {
      const r = run(ctx, ["--server", "ExampleServer"]);
      const res = byName(r.out, "ExampleServer");
      assert.equal(res.outcome, "still-failing");
      assert.equal(r.out.retry, false);
      assert.equal(r.status, 1);
      const log = res.log.join("\n");
      assert.match(log, /MCP initialize JSON-RPC call failed/);
      assert.match(log, /OAuth authentication required/);
      assert.doesNotMatch(log, /Retry scheduled/);
      assert.equal(restarts(r.calls).length, 1);
    } finally {
      cleanup(ctx);
    }
  });

  it("masks credentials in the log lines it reports", () => {
    const ctx = setup({ after: "list-stuck.json" });
    try {
      const r = run(ctx, ["--server", "ExampleServer"]);
      const log = byName(r.out, "ExampleServer").log.join("\n");
      assert.doesNotMatch(log, /abc123secretvalue/);
      assert.match(log, /\[redacted\]/);
    } finally {
      cleanup(ctx);
    }
  });

  it("reports still-failing when the restart command itself fails", () => {
    const ctx = setup();
    try {
      const r = run(ctx, ["--server", "ExampleServer"], { STUB_RESTART_FAILS: "1" });
      const res = byName(r.out, "ExampleServer");
      assert.equal(res.outcome, "still-failing");
      assert.match(res.detail, /restart failed: boom/);
      assert.equal(r.status, 1);
    } finally {
      cleanup(ctx);
    }
  });

  it("never restarts a real OAuth server; it needs a browser sign-in", () => {
    const ctx = setup({ before: "list-oauth.json", after: "list-oauth.json" });
    try {
      const r = run(ctx);
      for (const name of ["OauthServer", "TokenServer"]) {
        const res = byName(r.out, name);
        assert.equal(res.outcome, "needs-human", name);
        assert.equal(res.action, `mcpproxy auth login --server=${name}`);
      }
      assert.deepEqual(restarts(r.calls), []);
      assert.equal(r.status, 1);
    } finally {
      cleanup(ctx);
    }
  });

  it("does not restart a server again inside the cooldown window, across runs", () => {
    const ctx = setup({ after: "list-stuck.json" });
    try {
      const first = run(ctx, ["--server", "ExampleServer"]);
      assert.equal(byName(first.out, "ExampleServer").outcome, "still-failing");
      const second = run(ctx, ["--server", "ExampleServer"]);
      const res = byName(second.out, "ExampleServer");
      assert.equal(res.outcome, "already-tried");
      assert.match(res.detail, /result: still-failing/);
      assert.equal(second.status, 1);
      assert.equal(restarts(second.calls).length, 1);
    } finally {
      cleanup(ctx);
    }
  });

  it("restarts again once the cooldown has passed", () => {
    const ctx = setup({ after: "list-stuck.json" });
    try {
      run(ctx, ["--server", "ExampleServer"]);
      const again = run(ctx, ["--server", "ExampleServer", "--cooldown", "0"]);
      assert.equal(byName(again.out, "ExampleServer").outcome, "still-failing");
      assert.equal(restarts(again.calls).length, 2);
    } finally {
      cleanup(ctx);
    }
  });

  it("--dry-run reports what it would do without restarting or recording anything", () => {
    const ctx = setup();
    try {
      const r = run(ctx, ["--dry-run"]);
      assert.equal(byName(r.out, "ExampleServer").outcome, "would-restart");
      assert.deepEqual(restarts(r.calls), []);
      assert.equal(existsSync(ctx.state), false);
      assert.equal(r.status, 0);
    } finally {
      cleanup(ctx);
    }
  });

  it("without --server, leaves healthy and disabled servers alone and restarts only the stuck one", () => {
    const ctx = setup();
    try {
      const r = run(ctx);
      assert.deepEqual(r.out.results.map((x) => x.name), ["ExampleServer"]);
      assert.deepEqual(restarts(r.calls), ["upstream restart --server ExampleServer"]);
    } finally {
      cleanup(ctx);
    }
  });

  it("a named server that is already connected is reported healthy, so the caller just retries", () => {
    const ctx = setup();
    try {
      const r = run(ctx, ["--server", "OtherServer"]);
      assert.equal(byName(r.out, "OtherServer").outcome, "healthy");
      assert.equal(r.out.retry, true);
      assert.deepEqual(restarts(r.calls), []);
    } finally {
      cleanup(ctx);
    }
  });

  it("a named disabled or unknown server needs a human and is not restarted", () => {
    const ctx = setup();
    try {
      const r = run(ctx, ["--server", "DisabledServer", "--server", "Nope"]);
      assert.equal(byName(r.out, "DisabledServer").outcome, "needs-human");
      assert.equal(byName(r.out, "Nope").outcome, "needs-human");
      assert.deepEqual(restarts(r.calls), []);
    } finally {
      cleanup(ctx);
    }
  });

  it("exits 2 and restarts nothing when mcpproxy cannot be queried", () => {
    const ctx = setup();
    try {
      const r = run(ctx, ["--server", "ExampleServer"], { STUB_LIST_FAILS: "1" });
      assert.equal(r.status, 2);
      assert.equal(r.out.retry, false);
      assert.match(r.out.error, /not restarting it/);
      assert.deepEqual(restarts(r.calls), []);
    } finally {
      cleanup(ctx);
    }
  });

  it("only ever runs mcpproxy upstream list, restart and logs, one server at a time", () => {
    const ctx = setup({ after: "list-stuck.json" });
    try {
      const r = run(ctx);
      for (const c of r.calls) assert.match(c, /^upstream (list --json|restart --server \S+|logs --server \S+ --tail \d+)$/);
      const source = readFileSync(SCRIPT, "utf8")
        .split("\n")
        .filter((l) => !l.trim().startsWith("#"))
        .join("\n");
      for (const banned of [/launchctl/, /pkill|killall|\bkill\b/, /\bapprove\b/, /--all/, /mcp_config/, /"\$bin" auth/]) {
        assert.doesNotMatch(source, banned);
      }
    } finally {
      cleanup(ctx);
    }
  });
});

describe("pr-steward wiring", () => {
  const skill = readFileSync(join(ROOT, "plugins/agent-triage/skills/pr-steward/SKILL.md"), "utf8");

  it("points at a helper script and doc that exist", () => {
    assert.match(skill, /\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/mcp-reconnect\.sh --server/);
    assert.match(skill, /\$\{CLAUDE_PLUGIN_ROOT\}\/docs\/mcp-reconnect\.md/);
    assert.equal(existsSync(SCRIPT), true);
    assert.equal(existsSync(join(ROOT, "plugins/agent-triage/docs/mcp-reconnect.md")), true);
  });

  it("keys on the Pending Auth failure and never asks for or runs an mcpproxy restart", () => {
    assert.match(skill, /is not connected \(state: Pending Auth\)/);
    assert.match(skill, /never restart it yourself/);
  });
});
