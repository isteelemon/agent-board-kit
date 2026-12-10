// Board themes: the one place for the theme rule in JavaScript. Pure: no Herdr calls.
// tools/vault_sync.py and tools/claim.py carry the Python twin (TASK-80); both are tested against the shared case
// list tests/theme-cases.json, so they must give the same answer for the same cards.
//
// themes.json (in <board_dir>): { "themes": [ { "key", "title", "color", "stories"?: true } ] }, listed top to bottom.
//   - a card has one theme, as a label `theme-<key>` (key compared lowercase);
//   - several theme labels: the first in theme order wins; a theme-* label with an unknown key is ignored;
//   - without a theme label, a story card (label `jira`) or a card belonging to a story (stories.js) gets the first
//     theme flagged "stories": true; everything else is Unsorted (theme null, listed before all themes);
//   - "no Jira" marker: a card in a stories theme that is neither a story card, nor in a story, nor has a Jira key
//     (/\b[A-Z][A-Z0-9_]*-\d+\b/, ASCII, case-sensitive) in its title.
import { isStory, storyGroups } from "./stories.js";

export const THEME_PREFIX = "theme-";
export const UNSORTED = { key: null, title: "Unsorted", color: "#8a8f98" };
const JIRA_KEY = /\b[A-Z][A-Z0-9_]*-[0-9]+\b/;

// text of themes.json -> { themes: [{ key, title, color, stories }], why? }; broken file = no themes (board as before)
export function parseThemes(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return { themes: [], why: `themes.json is not valid JSON (${e.message ?? e})` }; }
  const seen = new Set();
  const themes = [];
  for (const t of Array.isArray(j?.themes) ? j.themes : []) {
    const key = typeof t?.key === "string" ? t.key.trim().toLowerCase() : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    themes.push({ key, title: typeof t.title === "string" && t.title.trim() ? t.title.trim() : key,
      color: typeof t.color === "string" && t.color.trim() ? t.color.trim() : UNSORTED.color, stories: t.stories === true });
  }
  return { themes };
}

// -> the theme key of a card, or null (Unsorted). groups: storyGroups(tasks)
export function themeOf(t, themes, groups) {
  const labels = new Set((t?.labels ?? []).map((l) => String(l).toLowerCase()));
  for (const th of themes) if (labels.has(THEME_PREFIX + th.key)) return th.key;
  if (isStory(t) || groups?.has(t?.id)) return themes.find((th) => th.stories)?.key ?? null;
  return null;
}

export function noJira(t, themes, groups) {
  const key = themeOf(t, themes, groups);
  const th = themes.find((x) => x.key === key);
  if (!th?.stories || isStory(t) || groups?.has(t.id)) return false;
  return !JIRA_KEY.test(String(t.title ?? ""));
}

// sort rank: Unsorted -1, then the theme's position
export const themeRank = (key, themes) => (key === null ? -1 : themes.findIndex((th) => th.key === key));

// stable: keeps the order inside each theme. -> [{ theme: {key,title,color}, tasks }] (empty sections left out)
export function sections(list, themes, groups) {
  if (!themes.length) return [{ theme: null, tasks: list }];
  const by = new Map();
  for (const t of list) {
    const k = themeOf(t, themes, groups);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(t);
  }
  return [...by.keys()].sort((a, b) => themeRank(a, themes) - themeRank(b, themes))
    .map((k) => ({ theme: k === null ? UNSORTED : themes.find((th) => th.key === k), tasks: by.get(k) }));
}

export const sortByTheme = (list, themes, groups) => sections(list, themes, groups).flatMap((s) => s.tasks);
