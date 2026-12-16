// Tests when the strip leaves out Answers / Terminal (herdr/mods/taskboard/pagetab.js).
// Run: node tests/pagetab.test.mjs
import assert from "node:assert/strict";
import { isPageTab, isTallTab, findNode, tabCommands } from "../herdr/mods/taskboard/pagetab.js";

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
assert.equal(isTallTab("usage", panes), true);
assert.equal(isTallTab("mixed", panes), false);
assert.equal(isTallTab("notes", [{ tab: "notes", terminal: null, mod: "file-editor" }]), false); // keeps the board

const tree = { id: "root", children: [{ id: "body", children: [{ id: "taskboard", hidden: true }] }] };
assert.equal(findNode(tree, "taskboard").hidden, true);
assert.equal(findNode(tree, "nope"), null);

// which commands a tab change runs
const ids = { stack: "lower", tabChild: "work", board: "taskboard", choice: "answers" };
const agent = { page: false, tall: false };
const notes = { page: true, tall: false };
const usage = { page: true, tall: true };
const select = (child) => ["layout.select", { stack: "lower", child }];
const hide = ["layout.hide", { id: "taskboard" }];
const show = ["layout.show", { id: "taskboard" }];
assert.deepEqual(tabCommands(null, agent, { ...ids, hidden: false }), []); // start on an agent: nothing to do
assert.deepEqual(tabCommands(null, agent, { ...ids, hidden: true }), [show]); // closed on the usage tab last time
assert.deepEqual(tabCommands(agent, usage, { ...ids, hidden: false }), [select("work"), hide]);
assert.deepEqual(tabCommands(usage, agent, { ...ids, hidden: true }), [select("answers"), show]);
assert.deepEqual(tabCommands(usage, notes, { ...ids, hidden: true }), [show]);
assert.deepEqual(tabCommands(notes, agent, { ...ids, hidden: true }), [select("answers")]); // hidden by hand: stays
console.log("ok");
