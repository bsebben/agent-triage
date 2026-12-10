import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

// A browser script, so it is evaluated in a vm sandbox.
const sandbox = {
  escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
};
createContext(sandbox);
runInContext(readFileSync(new URL("../public/ticket-sweep-modal.js", import.meta.url), "utf-8"), sandbox);

const preview = (over = {}) => ({
  moves: [],
  mismatches: [],
  unmatchedPrs: [],
  parentWarnings: [],
  blocked: [],
  ...over,
});

describe("renderTicketSweepJob", () => {
  it("shows a spinner and progress text while previewing", () => {
    const html = sandbox.renderTicketSweepJob({ phase: "previewing" });
    assert.match(html, /Checking your tickets/);
    assert.match(html, /class="sweep-spinner"/);
  });

  it("shows a spinner while applying but not once finished", () => {
    assert.match(sandbox.renderTicketSweepJob({ phase: "applying", moves: [{}] }), /class="sweep-spinner"/);
    assert.ok(!sandbox.renderTicketSweepJob({ phase: "applied", results: [] }).includes("sweep-spinner"));
    assert.ok(!sandbox.renderTicketSweepJob({ phase: "preview", preview: preview() }).includes("sweep-spinner"));
  });

  it("lists each proposed move with a checked box and an apply count", () => {
    const html = sandbox.renderTicketSweepJob({
      phase: "preview",
      preview: preview({
        moves: [
          { key: "ABC-1", summary: "Fix it", url: "https://x/ABC-1", from: "In Progress", to: "In Review", pr: { number: 7, url: "https://x/pr/7" } },
          { key: "ABC-2", summary: "Ship it", from: "In Review", to: "Done" },
        ],
      }),
    });
    assert.match(html, /data-key="ABC-1" data-to="In Review"/);
    assert.match(html, /In Progress &rarr; In Review/);
    assert.match(html, /Nothing has changed in Jira yet/);
    assert.match(html, /Apply 2/);
    assert.equal((html.match(/type="checkbox" checked/g) || []).length, 2);
  });

  it("escapes ticket text", () => {
    const html = sandbox.renderTicketSweepJob({
      phase: "preview",
      preview: preview({ moves: [{ key: "ABC-1", summary: "<img src=x>", to: "Done" }] }),
    });
    assert.ok(!html.includes("<img src=x>"));
    assert.match(html, /&lt;img src=x&gt;/);
  });

  it("offers no apply when nothing needs to move", () => {
    const html = sandbox.renderTicketSweepJob({ phase: "preview", preview: preview() });
    assert.match(html, /Nothing needs to move/);
    assert.ok(!html.includes('data-action="apply"'));
  });

  it("shows mismatches, parent warnings and unmatched PRs", () => {
    const html = sandbox.renderTicketSweepJob({
      phase: "preview",
      preview: preview({
        mismatches: [{ key: "ABC-9", note: "only a draft PR" }],
        parentWarnings: [{ key: "ABC-3", behind: [{ key: "ABC-4", status: "In Progress" }] }],
        unmatchedPrs: [{ url: "https://x/pr/1", title: "No key here" }],
      }),
    });
    assert.match(html, /only a draft PR/);
    assert.match(html, /ABC-4 \(In Progress\)/);
    assert.match(html, /No key here/);
  });

  it("lists tickets that need acceptance guidance even when nothing can move", () => {
    const html = sandbox.renderTicketSweepJob({
      phase: "preview",
      preview: preview({ blocked: [{ key: "ABC-5", summary: "Add a thing", url: "https://x/ABC-5", note: "No acceptance section" }] }),
    });
    assert.match(html, /Needs acceptance guidance/);
    assert.match(html, /ABC-5/);
    assert.match(html, /No acceptance section/);
    assert.match(html, /Nothing needs to move/);
    assert.ok(!html.includes('data-action="apply"'));
  });

  it("shows every matched PR and the note on a move", () => {
    const html = sandbox.renderTicketSweepJob({
      phase: "preview",
      preview: preview({
        moves: [{
          key: "ABC-1", to: "Done", from: "In Review",
          prs: [{ number: 7, url: "https://x/pr/7" }, { number: 9, url: "https://x/pr/9" }],
          note: "PR 9 is a prerequisite",
        }],
      }),
    });
    assert.match(html, /#7/);
    assert.match(html, /#9/);
    assert.match(html, /PR 9 is a prerequisite/);
  });

  it("reports what changed after an apply, including failures", () => {
    const html = sandbox.renderTicketSweepJob({
      phase: "applied",
      results: [{ key: "ABC-1", to: "Done", ok: true }, { key: "ABC-2", to: "Done", ok: false, error: "no transition" }],
    });
    assert.match(html, /ABC-1<\/strong> moved to Done/);
    assert.match(html, /ABC-2<\/strong> not moved: no transition/);
  });

  it("offers a retry after a failed preview but not after a failed apply", () => {
    const previewFail = sandbox.renderTicketSweepJob({ phase: "error", failedDuring: "preview", error: "boom" });
    assert.match(previewFail, /preview failed: boom/);
    assert.match(previewFail, /data-action="retry"/);
    const applyFail = sandbox.renderTicketSweepJob({ phase: "error", failedDuring: "apply", error: "boom" });
    assert.ok(!applyFail.includes('data-action="retry"'));
  });

  it("shows the move count while applying", () => {
    assert.match(sandbox.renderTicketSweepJob({ phase: "applying", moves: [{}, {}] }), /Moving 2 tickets/);
  });
});
