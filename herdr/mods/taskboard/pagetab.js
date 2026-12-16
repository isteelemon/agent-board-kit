// A "page" tab holds only mod panes and no terminal (Agent usage, Review notes). It has no agent, so the strip leaves
// out Answers / Terminal there and the stack under the board shows the tab itself. Pure; test: tests/pagetab.test.mjs.
// tab: focused()?.tab; paneList: herdr panes() (tab, terminal, mod)
export function isPageTab(tab, paneList) {
  const here = tab ? paneList.filter((p) => p.tab === tab) : [];
  return here.some((p) => p.mod) && !here.some((p) => p.terminal);
}

// A page that needs the whole height: the strip hides the board above it while its tab is open.
export const TALL_MODS = ["agent-usage"];
export function isTallTab(tab, paneList) {
  return isPageTab(tab, paneList) && paneList.some((p) => p.tab === tab && TALL_MODS.includes(p.mod));
}

// the layout node with this id (herdr layout()), or null
export function findNode(node, id) {
  if (!node) return null;
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const hit = findNode(c, id); if (hit) return hit; }
  return null;
}

// What to run when the open tab changed. was/now: {page, tall}; was = null before the first look; hidden: the board is
// hidden now; choice: the stack child the owner picked. -> [[command, args], ...]
export function tabCommands(was, now, { hidden, choice, stack, tabChild, board }) {
  const out = [];
  if (now.page ? !was?.page : was?.page) out.push(["layout.select", { stack, child: now.page ? tabChild : choice }]);
  if (now.tall !== was?.tall && now.tall !== hidden) out.push([now.tall ? "layout.hide" : "layout.show", { id: board }]);
  return out;
}
