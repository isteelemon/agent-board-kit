// Tests when the strip leaves out Answers / Terminal (herdr/mods/taskboard/pagetab.js).
// Run: node tests/pagetab.test.mjs
import assert from "node:assert/strict";
import { isPageTab } from "../herdr/mods/taskboard/pagetab.js";

const panes = [
  { tab: "usage", terminal: null, mod: "agent-usage" },
  { tab: "agent", terminal: "t1" },
  { tab: "mixed", terminal: null, mod: "file-editor" },
  { tab: "mixed", terminal: "t2" },
];
assert.equal(isPageTab("usage", panes), true);
assert.equal(isPageTab("agent", panes), false);
assert.equal(isPageTab("mixed", panes), false); // an agent beside the page: both views make sense
assert.equal(isPageTab("empty", panes), false);
assert.equal(isPageTab(undefined, panes), false);
console.log("ok");
