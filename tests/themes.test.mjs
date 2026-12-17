// Tests the theme rule (herdr/mods/taskboard/themes.js) against the shared case list tests/theme-cases.json.
// The Python twin (board/tools) reads the same file. Run: node tests/themes.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { storyGroups } from "../herdr/mods/taskboard/stories.js";
import { themeOf, noJira, sortByTheme, sections, parseThemes } from "../herdr/mods/taskboard/themes.js";

const c = JSON.parse(readFileSync(new URL("./theme-cases.json", import.meta.url), "utf8"));
const groups = storyGroups(c.tasks);
for (const t of c.tasks) {
  assert.equal(themeOf(t, c.themes, groups), c.expect[t.id].theme, `${t.id} theme`);
  assert.equal(noJira(t, c.themes, groups), c.expect[t.id].noJira, `${t.id} noJira`);
}
// order: Unsorted first, then themes in file order, ID order kept inside a theme (the input order here)
const shuffled = c.tasks.slice().reverse();
assert.deepEqual(sortByTheme(c.tasks, c.themes, groups).map((t) => t.id), c.order);
// stable sort: shuffled (reversed) input keeps each theme's run, reversed inside it (c.order grouped by theme, each run reversed)
const runs = [];
for (const id of c.order) {
  const theme = c.expect[id].theme;
  const last = runs[runs.length - 1];
  if (last && last.theme === theme) last.ids.push(id); else runs.push({ theme, ids: [id] });
}
assert.deepEqual(sortByTheme(shuffled, c.themes, groups).map((t) => t.id), runs.flatMap((r) => r.ids.slice().reverse()));
// empty sections are left out; no themes = one plain section
assert.deepEqual(sections([c.tasks[4]], c.themes, groups).map((s) => s.theme.key), ["board-herdr"]);
assert.equal(sections(c.tasks, [], groups).length, 1);
// no stories theme: story cards are Unsorted
assert.equal(themeOf(c.tasks[0], c.themes.map((t) => ({ ...t, stories: false })), groups), null);
// parse
assert.deepEqual(parseThemes(JSON.stringify({ themes: [{ key: "A", title: "x" }, { key: "a" }, {}] })).themes.map((t) => t.key), ["a"]);
assert.equal(parseThemes("{nope").themes.length, 0);
console.log("themes ok");
