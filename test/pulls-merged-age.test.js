import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const sandbox = {
  state: {},
  appConfig: {},
  escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
};
createContext(sandbox);
for (const file of ["../public/pull-icons.js", "../src/tabs/pulls.client.js"]) {
  runInContext(readFileSync(new URL(file, import.meta.url), "utf-8"), sandbox);
}
const { mergedAge } = sandbox;

const NOW = Date.parse("2026-12-10T12:00:00Z");
const daysAgo = (n) => new Date(NOW - n * 24 * 60 * 60 * 1000).toISOString();

describe("mergedAge", () => {
  it("shows whole days since the merge", () => {
    const html = mergedAge(daysAgo(3.5), NOW);
    assert.match(html, />3d</);
    assert.match(html, /title="Merged 3 days ago"/);
  });

  it("uses the singular for one day", () => {
    assert.match(mergedAge(daysAgo(1), NOW), /title="Merged 1 day ago"/);
  });

  it("marks same-day merges as under a day", () => {
    const html = mergedAge(daysAgo(0.2), NOW);
    assert.match(html, /&lt;1d/);
    assert.match(html, /title="Merged today"/);
  });

  it("renders nothing without a merge date", () => {
    assert.equal(mergedAge(null, NOW), "");
  });
});
