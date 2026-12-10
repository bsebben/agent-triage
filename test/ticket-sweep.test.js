import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPreviewPrompt,
  buildApplyPrompt,
  sanitizeMoves,
  parseResult,
  normalizePreview,
  normalizeResults,
  createSweepJob,
} from "../src/ticket-sweep.js";

const envelope = (result, extra = {}) => JSON.stringify({ result, is_error: false, ...extra });
const fenced = (obj) => `Here you go.\n\`\`\`json\n${JSON.stringify(obj)}\n\`\`\``;
const settle = () => new Promise((r) => setImmediate(r));

describe("prompts", () => {
  it("previews with no arguments by default", () => {
    assert.equal(buildPreviewPrompt({}), "/agent-triage:ticket-sweep --mode preview");
  });

  it("passes the configured project and merged status", () => {
    const prompt = buildPreviewPrompt({ sweepProject: "ABC", sweepMergedStatus: "Acceptance" });
    assert.equal(prompt, "/agent-triage:ticket-sweep --mode preview --project 'ABC' --merged 'Acceptance'");
  });

  it("requires acceptance guidance only for an explicit true", () => {
    assert.equal(
      buildPreviewPrompt({ sweepRequireAcceptance: true }),
      "/agent-triage:ticket-sweep --mode preview --require-acceptance",
    );
    for (const value of ["true", 1, null, undefined, false]) {
      assert.equal(buildPreviewPrompt({ sweepRequireAcceptance: value }), "/agent-triage:ticket-sweep --mode preview");
    }
  });

  it("drops config values that could carry extra instructions", () => {
    const prompt = buildPreviewPrompt({ sweepProject: "ABC; rm -rf", sweepMergedStatus: "Done'; echo hi #" });
    assert.equal(prompt, "/agent-triage:ticket-sweep --mode preview");
  });

  it("builds an apply prompt from the moves and label", () => {
    const prompt = buildApplyPrompt([{ key: "ABC-1", to: "In Review" }], { sweepLabel: "auto" });
    assert.equal(
      prompt,
      `/agent-triage:ticket-sweep --mode apply --moves '[{"key":"ABC-1","to":"In Review"}]' --label 'auto'`,
    );
  });
});

describe("sanitizeMoves", () => {
  it("keeps well-formed moves, uppercases keys and drops duplicates", () => {
    const moves = sanitizeMoves([
      { key: "abc-1", to: "In Review" },
      { key: "ABC-1", to: "Done" },
      { key: "bad key", to: "Done" },
      { key: "ABC-2", to: "x".repeat(200) },
      null,
    ]);
    assert.deepEqual(moves, [{ key: "ABC-1", to: "In Review" }]);
  });

  it("returns an empty list for non-arrays", () => {
    assert.deepEqual(sanitizeMoves("ABC-1"), []);
  });
});

describe("parseResult", () => {
  it("reads the last fenced json block", () => {
    const text = `${fenced({ a: 1 })}\nand then\n${fenced({ b: 2 })}`;
    assert.deepEqual(parseResult(text), { b: 2 });
  });

  it("reads bare json", () => {
    assert.deepEqual(parseResult('Done: {"results":[]}'), { results: [] });
  });

  it("returns null when there is nothing to parse", () => {
    assert.equal(parseResult("no json here"), null);
    assert.equal(parseResult("{ not json }"), null);
  });
});

describe("normalizers", () => {
  it("fills missing preview lists and drops malformed moves", () => {
    const preview = normalizePreview({ moves: [{ key: "ABC-1", to: "In Review" }, { key: "nope" }] });
    assert.deepEqual(preview, {
      moves: [{ key: "ABC-1", to: "In Review" }],
      mismatches: [],
      unmatchedPrs: [],
      parentWarnings: [],
      blocked: [],
    });
  });

  it("keeps blocked tickets that have a valid key and drops the rest", () => {
    const preview = normalizePreview({
      blocked: [{ key: "ABC-2", summary: "s", note: "no acceptance section" }, { key: "nope" }, null],
    });
    assert.deepEqual(preview.blocked, [{ key: "ABC-2", summary: "s", note: "no acceptance section" }]);
  });

  it("marks only explicit successes as ok", () => {
    const results = normalizeResults({ results: [{ key: "ABC-1", to: "Done", ok: true }, { key: "ABC-2", to: "Done" }] });
    assert.deepEqual(results, [
      { key: "ABC-1", to: "Done", ok: true, error: undefined },
      { key: "ABC-2", to: "Done", ok: false, error: "failed" },
    ]);
  });
});

describe("sweep job", () => {
  it("previews with read-only tools and stores the proposed moves", async () => {
    let args;
    const job = createSweepJob({
      run: async (a) => {
        args = a;
        return envelope(fenced({ moves: [{ key: "ABC-1", to: "In Review", from: "In Progress" }] }));
      },
    });
    assert.deepEqual(job.start({}), { ok: true });
    assert.equal(job.get().phase, "previewing");
    await settle();
    assert.equal(job.get().phase, "preview");
    assert.equal(job.get().preview.moves[0].key, "ABC-1");
    const tools = args[args.indexOf("--allowedTools") + 1];
    assert.ok(!tools.includes("call_tool_write"));
    assert.ok(args.includes("--no-session-persistence"));
  });

  it("applies with write tools and records the results", async () => {
    const runs = [];
    const job = createSweepJob({
      run: async (a) => {
        runs.push(a);
        return runs.length === 1
          ? envelope(fenced({ moves: [{ key: "ABC-1", to: "Done" }] }))
          : envelope(fenced({ results: [{ key: "ABC-1", to: "Done", ok: true }] }));
      },
    });
    job.start({});
    await settle();
    assert.deepEqual(job.apply([{ key: "ABC-1", to: "Done" }], {}), { ok: true });
    assert.equal(job.get().phase, "applying");
    await settle();
    assert.equal(job.get().phase, "applied");
    assert.equal(job.get().results[0].ok, true);
    const tools = runs[1][runs[1].indexOf("--allowedTools") + 1];
    assert.ok(tools.includes("call_tool_write"));
  });

  it("refuses to start or apply while a run is in flight", async () => {
    let release;
    const job = createSweepJob({ run: () => new Promise((r) => { release = r; }) });
    job.start({});
    assert.equal(job.start({}).ok, false);
    assert.equal(job.apply([{ key: "ABC-1", to: "Done" }], {}).ok, false);
    release(envelope(fenced({ moves: [] })));
    await settle();
  });

  it("rejects an apply with no valid moves", async () => {
    const job = createSweepJob({ run: async () => envelope(fenced({ moves: [] })) });
    job.start({});
    await settle();
    assert.equal(job.apply([{ key: "bad" }], {}).ok, false);
  });

  it("rejects an apply when there is no preview, or after one already ran", async () => {
    let runs = 0;
    const job = createSweepJob({
      run: async () => {
        runs += 1;
        return envelope(fenced({ moves: [{ key: "ABC-1", to: "Done" }], results: [] }));
      },
    });
    assert.equal(job.apply([{ key: "ABC-1", to: "Done" }], {}).ok, false);
    job.start({});
    await settle();
    assert.equal(job.apply([{ key: "ABC-1", to: "Done" }], {}).ok, true);
    await settle();
    assert.equal(job.get().phase, "applied");
    assert.equal(job.apply([{ key: "ABC-1", to: "Done" }], {}).ok, false);
    assert.equal(runs, 2);
  });

  it("reports a failed run as an error", async () => {
    const job = createSweepJob({ run: async () => { throw new Error("spawn claude ENOENT"); } });
    job.start({});
    await settle();
    assert.equal(job.get().phase, "error");
    assert.equal(job.get().failedDuring, "preview");
    assert.match(job.get().error, /ENOENT/);
  });

  it("reports an error envelope and an unreadable reply", async () => {
    const errored = createSweepJob({ run: async () => envelope("login required", { is_error: true }) });
    errored.start({});
    await settle();
    assert.match(errored.get().error, /login required/);

    const unreadable = createSweepJob({ run: async () => envelope("I could not do that") });
    unreadable.start({});
    await settle();
    assert.match(unreadable.get().error, /result it could read/);
  });

  it("keeps the preview when an apply fails, and dismiss clears a finished job", async () => {
    let n = 0;
    const job = createSweepJob({
      run: async () => {
        n += 1;
        if (n === 1) return envelope(fenced({ moves: [{ key: "ABC-1", to: "Done" }] }));
        throw new Error("boom");
      },
    });
    job.start({});
    await settle();
    job.apply([{ key: "ABC-1", to: "Done" }], {});
    await settle();
    assert.equal(job.get().phase, "error");
    assert.equal(job.get().failedDuring, "apply");
    assert.equal(job.get().preview.moves.length, 1);
    job.dismiss();
    assert.equal(job.get(), null);
  });
});
