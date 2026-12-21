// Theme filter of the columns (TASK-108): which cards the board shows for the selected theme chips, the counts on
// the chips, whether the story chip row is shown, and how many Done/To Do cards to list. Pure: no Herdr calls.
// The theme of a card is themes.js themeOf(); stories.js has the story filter, which this one runs before.
import { themeOf } from "./themes.js";

export const UNSORTED_TOKEN = "~unsorted"; // the "Unsorted" chip (cards without a theme); no theme key can start with ~
export const DONE_SHOWN_DEFAULT = 12; // newest Done cards listed while Done is collapsed
export const TODO_SHOWN_DEFAULT = 20; // newest To Do cards listed while To Do is collapsed

// -> a positive whole number from the config key done_shown, else the default
export function doneShown(v) {
  return windowLimit(v, DONE_SHOWN_DEFAULT);
}

export function todoShown(v) {
  return windowLimit(v, TODO_SHOWN_DEFAULT);
}

function windowLimit(v, fallback) {
  const n = typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

// the selection is a list of theme keys and UNSORTED_TOKEN; empty = no filter ("All")
export const toggleTheme = (sel, token) => {
  const list = Array.isArray(sel) ? sel : [];
  return list.includes(token) ? list.filter((x) => x !== token) : [...list, token];
};
// drop keys of themes that are no longer in themes.json (a removed theme must not hide the whole board)
export function cleanThemeSelection(sel, themes) {
  const keys = new Set((themes ?? []).map((t) => t.key));
  return (Array.isArray(sel) ? sel : []).filter((x, i, a) => (x === UNSORTED_TOKEN || keys.has(x)) && a.indexOf(x) === i);
}

const tokenOf = (t, themes, groups) => themeOf(t, themes, groups) ?? UNSORTED_TOKEN;

// -> the cards of the selected themes (all of them with no selection)
export function filterByTheme(tasks, selection, themes, groups) {
  if (!selection?.length) return tasks;
  const want = new Set(selection);
  return tasks.filter((t) => want.has(tokenOf(t, themes, groups)));
}

// -> Map theme key | UNSORTED_TOKEN -> number of cards that are not in the done status (open cards); every theme
//    is present (0 when empty), Unsorted too
export function openCounts(tasks, themes, groups, doneStatus) {
  const m = new Map([...themes.map((t) => [t.key, 0]), [UNSORTED_TOKEN, 0]]);
  for (const t of tasks) if (t.status !== doneStatus) m.set(tokenOf(t, themes, groups), (m.get(tokenOf(t, themes, groups)) ?? 0) + 1);
  return m;
}

// the story chip row shows with no theme filter, or when the selection includes the theme marked "stories": true
export function showStoryRow(selection, themes) {
  if (!selection?.length) return true;
  const keys = themes.filter((t) => t.stories).map((t) => t.key);
  return selection.some((x) => keys.includes(x));
}

// Done column: the cards (already sorted newest first) listed now. -> { shown, total, hidden, collapsible }
export function doneWindow(sorted, limit, expanded) {
  return cardWindow(sorted, doneShown(limit), expanded);
}

// To Do uses the same window, with its own configurable limit and expansion state.
export function todoWindow(sorted, limit, expanded) {
  return cardWindow(sorted, todoShown(limit), expanded);
}

function cardWindow(sorted, n, expanded) {
  const total = sorted.length;
  const shown = expanded ? sorted : sorted.slice(0, n);
  return { shown, total, hidden: total - shown.length, collapsible: total > n };
}
