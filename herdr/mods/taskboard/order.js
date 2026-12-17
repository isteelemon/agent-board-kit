// The agents' fixed order: manager, reviewer, pool workers, then agents without a role. Pure: no Herdr calls.
// The agent line (data.js agentList) and the tab bar (main.js orderTabs, strip only) both follow it.

const RANK = { manager: 0, reviewer: 1, pool: 2 };
const rank = (role) => RANK[role] ?? 3;

// list: agents with a role; agents of the same role keep the order they came in (Herdr's: space, tab, pane)
export const byRole = (list) => list.slice().sort((a, b) => rank(a.role) - rank(b.role));

// spaceList: Herdr spaces [{tabs: [{id}]}]; list: agents [{tab (tab id), role}]
// -> [{tab, index}], the tab.move calls in order (index from 1). Within each space the tabs of agents with a role are
// sorted among the places they already have; every other tab (usage page, notes, agents without a role) stays where it
// is. Pool tabs keep their order, so dragging one past another lasts. Nothing to do = [].
export function planTabOrder(spaceList, list) {
  const best = new Map(); // a split tab counts as its first role in the order
  for (const a of list) if (a.tab && rank(a.role) < 3) best.set(a.tab, Math.min(rank(a.role), best.get(a.tab) ?? 3));
  const moves = [];
  for (const s of spaceList) {
    const now = (s.tabs ?? []).map((t) => t.id);
    const sorted = now.filter((id) => best.has(id)).sort((a, b) => best.get(a) - best.get(b));
    const want = now.map((id) => (best.has(id) ? sorted.shift() : id));
    want.forEach((id, i) => { // left to right: a moved tab pushes the rest right, so finished places stay right
      if (now[i] === id) return;
      now.splice(now.indexOf(id), 1);
      now.splice(i, 0, id);
      moves.push({ tab: id, index: i + 1 });
    });
  }
  return moves;
}
