// Run: node tests/todowindow.test.mjs. Synthetic cards only; no live board or herdr state.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { todoShown, todoWindow, doneWindow } from "../herdr/mods/taskboard/themefilter.js";
import { compareIds } from "../herdr/mods/taskboard/stories.js";
import { sections } from "../herdr/mods/taskboard/themes.js";

const cards = Array.from({ length: 15 }, (_, i) => ({
  id: `TASK-${i + 1}`, status: "Queued", updatedAt: `2026-01-${String(i + 1).padStart(2, "0")}`,
  labels: [i > 10 ? "theme-acme-jira" : "theme-board-herdr"],
}));
const defaultCards = Array.from({ length: 25 }, (_, i) => ({ id: `TASK-${i + 1}` }));
for (const [value, expected] of [[undefined, 20], [null, 20], [0, 20], [-1, 20], [1.5, 20],
  [true, 20], ["", 20], ["oops", 20], [Infinity, 20], [3, 3], ["7", 7], [12, 12]]) {
  assert.equal(todoShown(value), expected);
  assert.equal(todoWindow(defaultCards, value, false).shown.length, expected);
}
for (const [size, expanded, counts] of [[0, false, [0, 0, false]], [19, false, [19, 0, false]],
  [20, false, [20, 0, false]], [21, false, [20, 1, true]], [25, true, [25, 0, true]]]) {
  const win = todoWindow(defaultCards.slice(0, size), undefined, expanded);
  assert.deepEqual([win.shown.length, win.hidden, win.collapsible], counts);
  assert.equal(win.total, size);
}
assert.equal(doneWindow(defaultCards, undefined, false).shown.length, 12);
for (const [size, expanded, counts] of [[0, false, [0, 0, false]], [5, false, [5, 0, false]],
  [12, false, [12, 0, false]], [15, false, [12, 3, true]], [15, true, [15, 0, true]]]) {
  const win = todoWindow(cards.slice(0, size), 12, expanded);
  assert.deepEqual([win.shown.length, win.hidden, win.collapsible], counts);
  assert.equal(win.total, size);
}

// Run actual sorting/config mapping from data.js without importing the herdr runtime.
const data = readFileSync(new URL("../herdr/mods/taskboard/data.js", import.meta.url), "utf8");
const sortSource = data.match(/export function sortTasks\([\s\S]*?\n\}/)[0].replace("export ", "");
const sortTasks = runInNewContext(`(${sortSource})`, {
  DONE_SHOWN: 12, time: (t) => String(t.updatedAt ?? t.createdAt ?? ""), compareIds,
  PRIO: { high: 0, medium: 1, low: 2 },
});
const sorted = sortTasks(cards, "todo", Infinity);
assert.deepEqual(Array.from(sorted, (t) => t.id), cards.map((t) => t.id).reverse());
assert.equal(cards[0].id, "TASK-1"); // no mutation
assert.equal(sortTasks([{ id: "TASK-1", createdAt: "2026-02-01", priority: "low" },
  { id: "TASK-2", updatedAt: "2026-01-01", priority: "high", labels: ["rework"] }], "todo")[0].id, "TASK-1");
assert.equal(sortTasks([{ id: "TASK-1" }, { id: "TASK-2" }], "todo")[0].id, "TASK-2");
assert.equal(sortTasks([{ id: "TASK-1", priority: "low" }, { id: "TASK-2", priority: "high" }], "ready")[0].id, "TASK-2");
const mapping = data.match(/todoShown: ([^\n]+),/)[1];
for (const [value, expected] of [[undefined, 20], [null, 20], [0, 20], ["bad", 20], [4, 4]])
  assert.equal(runInNewContext(mapping, { cfg: { todo_shown: value }, todoShown }), expected);

// Execute board() with a builder stub: inspect actual card counts, headers and independent click callbacks.
const main = readFileSync(new URL("../herdr/mods/taskboard/main.js", import.meta.url), "utf8");
const boardSource = main.match(/  board\(\) \{[\s\S]*?(?=\n  \/\/ ---- Stories view)/)[0];
const themes = [{ key: "acme-jira", title: "ACME", color: "blue" }, { key: "board-herdr", title: "Board", color: "green" }];
let elements;
function builder() {
  const node = { children: [], idValue: null, click: null };
  elements.push(node);
  const proxy = new Proxy(node, { get(target, key) {
    if (key === "child") return (x) => { target.children.push(x); return proxy; };
    if (key === "children") return (xs) => { target.children.push(...xs); return proxy; };
    if (key === "id") return (x) => { target.idValue = x; return proxy; };
    if (key === "on_click") return (cb) => { target.click = cb; return proxy; };
    if (key === "when") return (condition, cb) => condition ? cb(proxy) : proxy;
    if (key in target) return target[key];
    return () => proxy;
  } });
  return proxy;
}
let selection = [];
const board = runInNewContext(`({${boardSource}})`, {
  agentList: () => [], isFree: () => false, available: () => [], shared: () => [],
  storyGroups: () => new Map(), cleanThemeSelection: () => selection, showStoryRow: () => false,
  filterByTheme: (ts, sel) => sel.length ? ts.filter((t) => t.labels.includes(`theme-${sel[0]}`)) : ts,
  filterTasks: (ts) => ts, sortTasks, doneWindow, todoWindow, sections,
  columns: () => [["todo", "Queued", "TO DO"], ["done", "Closed", "DONE"], ["ready", "Ready", "READY"]],
  div: builder, v_flex: builder, h_flex: builder, dot: () => "dot", mono: (_size, _color, text) => text,
  C: {}, COL_COLOR: {}, MONO: "mono", SANS: "sans", Date,
  HANDING_OUT: "handoff", REVIEWING: "review", THEME_FILTER: "themes",
});
Object.assign(board, { ok: true, cfg: { statuses: { done: "Closed" }, todoShown: 5, doneShown: 2 },
  tasks: [...cards, ...cards.slice(0, 4).map((t) => ({ ...t, id: `D-${t.id}`, status: "Closed" }))],
  themes, cooling: {}, todoOpen: false, doneOpen: false, themeBar: () => null,
  btn: () => "button", card: (t) => `card:${t.id}`,
});
const render = () => { elements = []; board.board(); };
const list = (key) => elements.find((el) => el.idValue === `list-${key}`);
const strings = () => elements.flatMap((el) => el.children).filter((x) => typeof x === "string");
render();
assert.equal(list("todo").children.filter((x) => typeof x === "string" && x.startsWith("card:")).length, 5);
assert.ok(strings().includes("5 of 15"));
assert.ok(strings().includes("1 of 11")); // partially visible theme section
assert.ok(strings().includes("4")); // fully visible theme section
assert.ok(strings().includes("2 of 4")); // Done still windowed
assert.ok(strings().includes("▾ show all 15 (10 more)"));
elements.find((el) => el.idValue === "todo-toggle").click(null, { notify() {} });
assert.equal(board.todoOpen, true);
assert.equal(board.doneOpen, false);
render();
assert.equal(list("todo").children.filter((x) => typeof x === "string" && x.startsWith("card:")).length, 15);
assert.ok(strings().includes("15"));
assert.ok(strings().includes("▴ only the newest 5"));
assert.ok(strings().includes("2 of 4"));
elements.find((el) => el.idValue === "todo-toggle").click(null, { notify() {} });
selection = ["board-herdr"];
render();
assert.equal(strings().filter((s) => s === "5 of 11").length, 2); // window AFTER filter; column and section agree
selection = ["acme-jira"];
render();
assert.equal(list("todo").children.filter((x) => typeof x === "string" && x.startsWith("card:")).length, 4);
assert.equal(elements.some((el) => el.idValue === "todo-toggle"), false);
assert.equal(board.tasks.length, 19); // view filtering/windowing never changes underlying tasks
console.log("todowindow: ok");
