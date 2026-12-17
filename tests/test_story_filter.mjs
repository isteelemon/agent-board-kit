// Tests the story colour and the columns filter (herdr/mods/taskboard/stories.js) on a temporary board of test cards.
// Run: node tests/test_story_filter.mjs
import assert from "node:assert/strict";
import { storyColor, STORY_PALETTE, filterTasks, toggleToken, cleanSelection, NO_STORY, waitingCount, compareIds } from "../herdr/mods/taskboard/stories.js";

// compareIds: numeric parts, not text (TASK-50 - a text/float compare reads TASK-13.10 as TASK-13.1)
assert.deepEqual(["TASK-13.2", "TASK-13.10", "TASK-13.1", "TASK-14", "TASK-13"].sort(compareIds),
  ["TASK-13", "TASK-13.1", "TASK-13.2", "TASK-13.10", "TASK-14"]);
assert.equal(compareIds("TASK-13.10", "TASK-13.1") > 0, true);
assert.equal(compareIds("TASK-13.1", "TASK-13.10") < 0, true);
assert.equal(compareIds("TASK-9", "TASK-9"), 0);

const tasks = [
  { id: "TASK-1", title: "ABC-1: first story", labels: ["jira"], status: "To Do" },
  { id: "TASK-2", title: "ABC-2: second story", labels: ["jira"], status: "To Do" },
  { id: "TASK-3", title: "sub of one", parentTaskId: "TASK-1", status: "To Do" },
  { id: "TASK-4", title: "names ABC-2 in the title", status: "Done" },
  { id: "TASK-5", title: "no story at all", status: "Ready for Agent" },
];
const ids = (l) => l.map((t) => t.id);

// colour: stable, from the palette, ten distinct colours reachable
assert.deepEqual(storyColor("ABC-1"), storyColor("ABC-1"));
assert.ok(STORY_PALETTE.includes(storyColor("ABC-1").fg));
assert.equal(new Set(STORY_PALETTE).size, STORY_PALETTE.length);
const used = new Set(Array.from({ length: 300 }, (_, i) => storyColor(`XYZ-${i}`).fg));
assert.ok(used.size >= 8, `only ${used.size} palette colours used`);
assert.match(storyColor("X-1").bg, /^#[0-9a-f]{8}$/);

// filter
assert.deepEqual(ids(filterTasks(tasks, [])), ids(tasks)); // All
assert.deepEqual(ids(filterTasks(tasks, ["TASK-1"])), ["TASK-3"]);
assert.deepEqual(ids(filterTasks(tasks, ["TASK-1", "TASK-2"])), ["TASK-3", "TASK-4"]); // multi-select
assert.deepEqual(ids(filterTasks(tasks, [NO_STORY])), ["TASK-5"]); // story cards are not "no story"
assert.deepEqual(ids(filterTasks(tasks, ["TASK-2", NO_STORY])), ["TASK-4", "TASK-5"]);

// toggle and clean-up
assert.deepEqual(toggleToken([], "TASK-1"), ["TASK-1"]);
assert.deepEqual(toggleToken(["TASK-1"], "TASK-1"), []);
assert.deepEqual(toggleToken(undefined, NO_STORY), [NO_STORY]);
assert.deepEqual(cleanSelection(["TASK-1", "TASK-99", NO_STORY, 7], tasks), ["TASK-1", NO_STORY]);
assert.deepEqual(cleanSelection(null, tasks), []);
assert.deepEqual(ids(filterTasks(tasks.filter((t) => t.id !== "TASK-1"), cleanSelection(["TASK-1"], tasks.filter((t) => t.id !== "TASK-1")))), ids(tasks.filter((t) => t.id !== "TASK-1")));

// no story cards: the board looks as before
const plain = tasks.filter((t) => !t.labels);
assert.deepEqual(ids(filterTasks(plain, [])), ids(plain));

// waiting count (TASK-49): story cards stay in Waiting by design and must not inflate it
const waitingTasks = [
  { id: "TASK-1", title: "ABC-1: a story", labels: ["jira"], status: "Waiting" },
  { id: "TASK-2", title: "ABC-2: another story", labels: ["jira"], status: "Waiting" },
  { id: "TASK-3", title: "needs the owner", status: "Waiting" },
  { id: "TASK-4", title: "also needs the owner", status: "Waiting" },
  { id: "TASK-5", title: "in progress", status: "In Progress" },
];
assert.equal(waitingCount(waitingTasks, "Waiting"), 2); // story cards left out, the two others count
assert.equal(waitingCount(waitingTasks, "Alex Review"), 0); // wrong status name: none
assert.equal(waitingCount(waitingTasks.filter((t) => !t.labels), "Waiting"), 2); // no story cards: looks as before
assert.equal(waitingCount([], "Waiting"), 0);
assert.equal(waitingCount(undefined, "Waiting"), 0);

console.log("ok");
