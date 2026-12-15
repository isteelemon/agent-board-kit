// A "page" tab holds only mod panes and no terminal (Agent usage, Review notes). It has no agent, so the strip leaves
// out Answers / Terminal there and the stack under the board shows the tab itself. Pure; test: tests/pagetab.test.mjs.
// tab: focused()?.tab; paneList: herdr panes() (tab, terminal, mod)
export function isPageTab(tab, paneList) {
  const here = tab ? paneList.filter((p) => p.tab === tab) : [];
  return here.some((p) => p.mod) && !here.some((p) => p.terminal);
}
