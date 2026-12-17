// Tab colours by board role. Pure: no Herdr calls. Same colours as the agent chips (taskboard main.js `C`, agentChip).
// text: the tab's name, bg / line: the tab, shown: the same for the tab that is open.
export const ROLE_COLOR = {
  manager: { text: "#b69cf0", bg: "#1f1b2b", line: "#3b3156", shownBg: "#33294d", shownLine: "#b69cf0" },
  reviewer: { text: "#f08fc0", bg: "#291c24", line: "#4f2f41", shownBg: "#472a3a", shownLine: "#f08fc0" },
  pool: { text: "#e0a15a", bg: "#241f18", line: "#4a3a22", shownBg: "#3d301c", shownLine: "#e0a15a" },
};
const ROLE = { manager: "manager", reviewer: "reviewer", yes: "pool" }; // the terminal label pickup=…, set by the taskboard

const labelsOf = (t) => {
  const l = t?.labels;
  return Array.isArray(l) ? Object.fromEntries(l.map((s) => String(s).split("=")).map(([k, ...v]) => [k, v.join("=")])) : l ?? {};
};

// terminalList: Herdr terminals(); -> Map address -> "manager" | "reviewer" | "pool" (terminals without a role left out)
export const rolesByTerminal = (terminalList) =>
  new Map(terminalList.map((t) => [t.address ?? t.id, ROLE[labelsOf(t).pickup]]).filter(([, role]) => role));

// the role a tab is coloured by: of its panes' roles the first in the order manager, reviewer, pool; null = none
export const tabRole = (tabId, paneList, roles) => {
  const here = paneList.filter((p) => p.tab === tabId && p.terminal).map((p) => roles.get(p.terminal));
  return Object.keys(ROLE_COLOR).find((r) => here.includes(r)) ?? null;
};
