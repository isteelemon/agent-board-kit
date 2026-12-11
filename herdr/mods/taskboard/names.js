// Agents named after the board task they hold. Pure: no Herdr calls, so the rules are easy to follow.
//
// An agent's pane gets the name "TASK-n <short title>" (pane.rename) while it holds a task (assignee @<address>,
// in a holding status: In Progress or Waiting), and its previous name back once it holds none (handed in,
// released, Done). Pane headers (layout board), the spaces sidebar and the picker show pane names. Tabs get the
// agent's address and task (planTabNames below, TASK-123).
//
// records (shared key taskboard.names, so a reload remembers): { [pane]: { task, set, prev } }
//   task  the task the name is for, set  the name the board gave, prev  the name the pane had before ("" = none).
// A name given by hand while the agent holds the task (pane name != set) wins: the board leaves it, and doesn't
// restore prev over it later either.

export const NAME_MAX = 32;

export function taskName(t) {
  const full = `${t.id} ${String(t.title ?? "").replace(/\s+/g, " ").trim()}`.trim();
  return full.length > NAME_MAX ? `${full.slice(0, NAME_MAX - 1).trimEnd()}…` : full;
}

// tasks: the board; agentList: herdr agents() (address, pane, pane_name); paneList: herdr panes() (pane, name);
// holding: the status names in which an agent holds its task (the config's in_progress and waiting)
// -> { renames: [{pane, name}], records } (records is a new object; only changed when something changed)
export function planNames(tasks, agentList, paneList, records, holding) {
  const HOLDING = new Set(holding);
  if (!paneList.length) return { renames: [], records: records ?? {} }; // layout not loaded: don't forget names we set
  const holds = new Map();
  for (const t of tasks) {
    const who = (t.assignees ?? [])[0]?.replace(/^@/, "");
    if (who && HOLDING.has(t.status) && !holds.has(who)) holds.set(who, t);
  }
  const current = new Map(paneList.filter((p) => p.terminal).map((p) => [p.pane, p.name ?? ""]));
  const next = { ...(records ?? {}) };
  const renames = [];
  const wanted = new Set();

  for (const a of agentList) {
    const t = holds.get(a.address);
    if (!t || !a.pane) continue;
    wanted.add(a.pane);
    const want = taskName(t);
    const cur = current.get(a.pane) ?? a.pane_name ?? "";
    const rec = next[a.pane];
    if (rec && rec.task === t.id) {
      if (cur !== rec.set) continue; // renamed by hand during this task: theirs wins
      if (cur !== want) { renames.push({ pane: a.pane, name: want }); next[a.pane] = { ...rec, set: want }; } // title changed
      continue;
    }
    // a new task for this pane: keep the name it had before the board's (not an older task name of ours)
    const prev = rec && cur === rec.set ? rec.prev : cur;
    next[a.pane] = { task: t.id, set: want, prev };
    if (cur !== want) renames.push({ pane: a.pane, name: want });
  }

  for (const [pane, rec] of Object.entries(next)) {
    if (wanted.has(pane)) continue;
    delete next[pane];
    if (current.has(pane) && current.get(pane) === rec.set) renames.push({ pane, name: rec.prev ?? "" }); // gone panes: nothing to do
  }
  return { renames, records: next };
}

// Tabs named after their agent (TASK-123): "<address> · TASK-n" while the agent holds a task, "<address> · <role>"
// otherwise (pool, reviewer, manager), so a card's @address leads to its tab and the tab bar shows who works where.
// Only a tab with exactly one pane and one agent. The board names a tab only while it is unnamed or still carries
// the name the board gave it (records), so a name the owner types wins until it is cleared again (tab.rename with
// an empty name). A tab whose agent has no role and no task, or is gone, gets its number back.
export const TAB_SEP = " · ";

export function tabName(address, task, role) {
  return task ? `${address}${TAB_SEP}${task}` : role ? `${address}${TAB_SEP}${role}` : null;
}

// list: agents [{address, tab (tab id), role, holds (task id or null)}]; tabList: herdr tabs [{id, name, named, panes}];
// records: shared taskboard.tabNames {[tab id]: the name the board set}
// -> { renames: [{tab, name}], records } (name "" = called by its number again)
export function planTabNames(list, tabList, records) {
  const before = records ?? {};
  if (!tabList.length) return { renames: [], records: before }; // layout not loaded: don't forget names we set
  const per = new Map();
  for (const a of list) if (a.tab) per.set(a.tab, [...(per.get(a.tab) ?? []), a]);
  const renames = [];
  const next = {};
  for (const t of tabList) {
    const ours = before[t.id];
    if (t.named && t.name !== ours) continue; // named by hand: theirs wins (and our record goes)
    const here = per.get(t.id) ?? [];
    const want = t.panes === 1 && here.length === 1 ? tabName(here[0].address, here[0].holds, here[0].role) : null;
    if (want) {
      next[t.id] = want;
      if (!(t.named && t.name === want)) renames.push({ tab: t.id, name: want });
    } else if (t.named && ours !== undefined) {
      renames.push({ tab: t.id, name: "" });
    }
  }
  return { renames, records: next };
}
