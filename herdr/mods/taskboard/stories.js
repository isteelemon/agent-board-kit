// Jira stories on the board: the grouping rule, the one place for it in JavaScript. Pure: no Herdr calls.
//
// The rule (spec "Board grouped by Jira stories", point 2; tools/vault_sync.py story_groups() is its Python twin and
// must give the same answer for the same cards):
//   - a story card is a card with label `jira` (compared lowercase); its own key is the KEY-nnnn at the start of
//     its title (/^\s*[A-Z][A-Z0-9_]*-\d+\b/, ASCII spaces only, as Python's re.ASCII \s; case-sensitive);
//     if two story cards carry the same key, the lower ID owns it (IDs compared by numeric parts);
//   - a card belongs to a story if its parentTaskId is a story card (a Backlog.md sub-task: TASK-n.1, ...);
//   - otherwise, as a fallback, if its title contains the key of a story card on word boundaries (ABC-44 does not
//     match in ABC-4400); with several keys in the title the first one in the title wins;
//   - a story card itself belongs to no story; everything else has no story.
// Tasks are Backlog.md's `task list --json` objects (id, title, labels, parentTaskId, status).

export const STORY_LABEL = "jira";
const KEY_AT_START = /^[ \t\n\r\f\v]*([A-Z][A-Z0-9_]*-\d+)\b/;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const isStory = (t) => (t?.labels ?? []).some((l) => String(l).toLowerCase() === STORY_LABEL);
export const storyKey = (t) => KEY_AT_START.exec(String(t?.title ?? ""))?.[1] ?? null;

// Story cards are not work waiting on the owner (import_jira_csv.py puts new ones in To Be Refined; older ones sit in Waiting), so they are
// not work waiting on the owner: the strip's "waiting on you" pill, the shared counts and the taskbar badge count
// only non-story cards in Waiting. The Waiting column itself still lists every card (TASK-49).
export const waitingCount = (tasks, waitingStatus) => (tasks ?? []).filter((t) => t?.status === waitingStatus && !isStory(t)).length;

// TASK-13 < TASK-13.1 < TASK-13.2 < TASK-14 (numeric parts, not text)
export function compareIds(a, b) {
  const pa = String(a).match(/\d+/g)?.map(Number) ?? [];
  const pb = String(b).match(/\d+/g)?.map(Number) ?? [];
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

// -> Map card id -> { story: story card id, key: its key or null, how: "sub-task" | "title key" } for every card
//    that belongs to a story; story cards and cards without a story are absent.
export function storyGroups(tasks) {
  const stories = new Map((tasks ?? []).filter(isStory).map((t) => [t.id, t]));
  const owner = new Map(); // key -> story card id
  for (const id of [...stories.keys()].sort(compareIds)) {
    const key = storyKey(stories.get(id));
    if (key && !owner.has(key)) owner.set(key, id);
  }
  // one alternation, longest key first; \b on both sides keeps ABC-44 out of ABC-4400
  const keys = [...owner.keys()].sort((a, b) => b.length - a.length);
  const pattern = keys.length ? new RegExp(`\\b(${keys.map(escape).join("|")})\\b`) : null;
  const groups = new Map();
  for (const t of tasks ?? []) {
    if (stories.has(t.id)) continue;
    if (t.parentTaskId && stories.has(t.parentTaskId)) {
      groups.set(t.id, { story: t.parentTaskId, key: storyKey(stories.get(t.parentTaskId)), how: "sub-task" });
      continue;
    }
    const m = pattern?.exec(String(t.title ?? ""));
    if (m) groups.set(t.id, { story: owner.get(m[1]), key: m[1], how: "title key" });
  }
  return groups;
}

// The Stories view's folders. doneStatus: the name of the done status; order: the status names in board order
// (members are listed in that order, then by ID).
// -> { folders: [{ id, key, title, status, done, total, members: [{ task, how }] }], none: { done, total, members },
//      groups } with id null for the "No story" folder. Open stories (not done) first, then by ID.
export function storyFolders(tasks, doneStatus, order = []) {
  const groups = storyGroups(tasks);
  const rank = (s) => { const i = order.indexOf(s); return i < 0 ? order.length : i; };
  const byStatus = (a, b) => rank(a.task.status) - rank(b.task.status) || compareIds(a.task.id, b.task.id);
  const tally = (members) => ({ done: members.filter((m) => m.task.status === doneStatus).length, total: members.length });
  const members = new Map();
  const none = [];
  for (const t of tasks ?? []) {
    if (isStory(t)) continue;
    const g = groups.get(t.id);
    if (!g) { none.push({ task: t, how: null }); continue; }
    if (!members.has(g.story)) members.set(g.story, []);
    members.get(g.story).push({ task: t, how: g.how });
  }
  const folders = (tasks ?? []).filter(isStory).map((s) => {
    const list = (members.get(s.id) ?? []).sort(byStatus);
    const key = storyKey(s);
    const title = key ? String(s.title).trim().slice(key.length).replace(/^\s*[:\-–]\s*/, "").trim() : String(s.title ?? "");
    return { id: s.id, key, title, status: s.status, members: list, ...tally(list) };
  }).sort((a, b) => (a.status === doneStatus) - (b.status === doneStatus) || compareIds(a.id, b.id));
  none.sort(byStatus);
  return { folders, none: { id: null, key: null, title: "No story", status: null, members: none, ...tally(none) }, groups };
}

// ---- colour per story and the columns filter (spec "Story filter and colours on the taskboard") -----------------
// A story's colour comes from its key (or, without a key, its card id): FNV-1a hash into a fixed palette, so it is
// the same after a restart and on another machine, with no configuration. Ten hues, all readable on the dark board.
export const STORY_PALETTE = [
  "#8fb4ff", "#f08fc0", "#7fdca8", "#e0a15a", "#c99cf5", "#4fd6e8", "#ef7a85", "#d6e06a", "#6fb3f2", "#f0b8e8",
];
export function storyColor(key) {
  let h = 0x811c9dc5;
  for (const ch of String(key ?? "")) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  const fg = STORY_PALETTE[h % STORY_PALETTE.length];
  return { fg, bg: `${fg}26` }; // bg: the same colour at about 15 % alpha
}

// The filter's selection is a list of tokens: a story card id, or NO_STORY. Empty = no filter ("All").
export const NO_STORY = "none";
export const toggleToken = (sel, token) => {
  const list = Array.isArray(sel) ? sel : [];
  return list.includes(token) ? list.filter((x) => x !== token) : [...list, token];
};
// drop tokens of stories that no longer exist (a deleted card must not hide the whole board)
export function cleanSelection(sel, tasks) {
  const ids = new Set((tasks ?? []).filter(isStory).map((t) => t.id));
  return (Array.isArray(sel) ? sel : []).filter((x) => x === NO_STORY || ids.has(x));
}
// -> the tasks the columns show. No selection: all. Else member cards of the selected stories, plus cards without a
//    story when NO_STORY is selected. Story cards themselves are not shown while a filter is active.
export function filterTasks(tasks, selection, groups = storyGroups(tasks)) {
  if (!selection?.length) return tasks;
  const want = new Set(selection);
  return tasks.filter((t) => {
    if (isStory(t)) return false;
    const g = groups.get(t.id);
    return g ? want.has(g.story) : want.has(NO_STORY);
  });
}
