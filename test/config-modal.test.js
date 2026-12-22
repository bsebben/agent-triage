import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const source = readFileSync(new URL("../public/config-modal.js", import.meta.url), "utf-8");
const KEY = "tabs.pulls.ignoredChecks";
const entry = { type: "array", default: [], description: "" };

function load(field) {
  const context = createContext({
    escapeHtml: (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;"),
    document: { querySelector: () => field },
  });
  runInContext(source, context);
  return context;
}

// JSON round trip: values built inside the vm context have a different Array prototype.
function collect(value) {
  const config = load({ value }).collectFormValues({ [KEY]: entry });
  return JSON.parse(JSON.stringify(config)).tabs.pulls.ignoredChecks;
}

// Opens the modal, puts `value` in the array field and clicks Save.
async function openAndSave(value) {
  const result = { posts: [], toast: false, closed: false, validity: null, reported: 0 };
  const field = {
    value,
    setCustomValidity: (message) => { result.validity = message; },
    reportValidity: () => { result.reported++; },
  };
  const elements = {};
  const panel = {
    querySelector: (selector) => (elements[selector] ??= {
      addEventListener(_type, handler) { this.click = handler; },
    }),
  };
  const context = load(field);
  Object.assign(context, {
    openOverlay: () => () => { result.closed = true; },
    sessionStorage: { setItem: () => { result.toast = true; } },
    fetch: async (_url, options) => {
      if (options) result.posts.push(JSON.parse(options.body));
      return { ok: true, json: async () => ({ schema: { [KEY]: { ...entry, group: "tabs.pulls" } }, raw: {}, resolved: {} }) };
    },
  });
  context.document.createElement = () => panel;
  await context.openConfigModal();
  await elements["#config-save"].click();
  return result;
}

describe("config modal array fields", () => {
  it("renders the list as JSON", () => {
    const html = load().renderField(KEY, entry, ["org/approval-gate"], undefined);
    assert.ok(html.includes('value="[&quot;org/approval-gate&quot;]"'));
  });

  it("renders the default when the config has no value", () => {
    assert.ok(load().renderField(KEY, entry, undefined, undefined).includes('value="[]"'));
  });

  it("saves a list rather than a string", () => {
    assert.deepEqual(collect('["a", "b (x, y)"]'), ["a", "b (x, y)"]);
  });

  it("saves the default when cleared", () => {
    assert.deepEqual(collect("  "), []);
  });

  for (const value of ["org/other", "org/a, org/b", '"org/other"']) {
    it(`flags ${value} and keeps the modal open without saving`, async () => {
      const result = await openAndSave(value);
      assert.match(result.validity, /JSON array/);
      assert.equal(result.reported, 1);
      assert.deepEqual(result.posts, []);
      assert.equal(result.toast, false);
      assert.equal(result.closed, false);
    });
  }

  it("saves and closes when the text is a JSON array", async () => {
    const result = await openAndSave('["org/other"]');
    assert.equal(result.validity, "");
    assert.deepEqual(result.posts, [{ tabs: { pulls: { ignoredChecks: ["org/other"] } } }]);
    assert.equal(result.toast, true);
    assert.equal(result.closed, true);
  });
});
