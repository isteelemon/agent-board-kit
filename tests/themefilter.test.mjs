// Tests the theme filter (herdr/mods/taskboard/themefilter.js). Run: node tests/themefilter.test.mjs
import assert from "node:assert/strict";
import { storyGroups } from "../herdr/mods/taskboard/stories.js";
import { UNSORTED_TOKEN as U, doneShown, toggleTheme, cleanThemeSelection, filterByTheme, openCounts, showStoryRow, doneWindow }
  from "../herdr/mods/taskboard/themefilter.js";

const themes = [{ key: "jira", title: "Jira", stories: true }, { key: "ops", title: "Ops" }, { key: "dec", title: "Dec" }];
const tasks = [
  { id: "TASK-1", title: "ABC-1: story", labels: ["jira"], status: "To Do" },
  { id: "TASK-2", title: "sub", parentTaskId: "TASK-1", status: "Done" },
  { id: "TASK-3", title: "ops thing", labels: ["theme-ops"], status: "To Do" },
  { id: "TASK-4", title: "ops again", labels: ["theme-ops"], status: "Waiting" },
  { id: "TASK-5", title: "no theme", labels: [], status: "Ready for Agent" },
  { id: "TASK-6", title: "old", labels: ["theme-gone"], status: "To Do" },
];
const groups = storyGroups(tasks);
const ids = (l) => l.map((t) => t.id);

// filter: none = all; multi-select; Unsorted; stories theme takes story cards and their members
assert.deepEqual(ids(filterByTheme(tasks, [], themes, groups)), ids(tasks));
assert.deepEqual(ids(filterByTheme(tasks, ["ops"], themes, groups)), ["TASK-3", "TASK-4"]);
assert.deepEqual(ids(filterByTheme(tasks, ["ops", "jira"], themes, groups)), ["TASK-1", "TASK-2", "TASK-3", "TASK-4"]);
assert.deepEqual(ids(filterByTheme(tasks, [U], themes, groups)), ["TASK-5", "TASK-6"]);

// counts: open cards only (Done left out), every theme present, Unsorted too
const c = openCounts(tasks, themes, groups, "Done");
assert.deepEqual([...c], [["jira", 1], ["ops", 2], ["dec", 0], [U, 2]]);

// story row: with no filter, or with the stories theme selected
assert.equal(showStoryRow([], themes), true);
assert.equal(showStoryRow(["ops"], themes), false);
assert.equal(showStoryRow(["ops", "jira"], themes), true);
assert.equal(showStoryRow([U], themes), false);
assert.equal(showStoryRow(["ops"], themes.map((t) => ({ ...t, stories: false }))), false); // no stories theme: hidden under a filter

// toggle and clean-up
assert.deepEqual(toggleTheme([], "ops"), ["ops"]);
assert.deepEqual(toggleTheme(["ops"], "ops"), []);
assert.deepEqual(toggleTheme(undefined, U), [U]);
assert.deepEqual(cleanThemeSelection(["ops", "gone", U, "ops"], themes), ["ops", U]);
assert.deepEqual(cleanThemeSelection("x", themes), []);

// Done window
const done = Array.from({ length: 30 }, (_, i) => ({ id: `TASK-${i}` }));
let w = doneWindow(done, 12, false);
assert.deepEqual([w.shown.length, w.total, w.hidden, w.collapsible], [12, 30, 18, true]);
w = doneWindow(done, 12, true);
assert.deepEqual([w.shown.length, w.hidden, w.collapsible], [30, 0, true]);
w = doneWindow(done.slice(0, 5), 12, false);
assert.deepEqual([w.shown.length, w.hidden, w.collapsible], [5, 0, false]);
assert.equal(doneWindow(done, "x", false).shown.length, 12); // bad config: default
assert.equal(doneShown(5), 5);
assert.equal(doneShown("7"), 7);
assert.equal(doneShown(0), 12);
assert.equal(doneShown(2.5), 12);
assert.equal(doneShown(null), 12);
console.log("themefilter: ok");
