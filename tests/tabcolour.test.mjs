// Tests which role colours a tab (herdr/mods/board-tabs/roles.js). Run: node tests/tabcolour.test.mjs
import assert from "node:assert/strict";
import { ROLE_COLOR, rolesByTerminal, tabRole } from "../herdr/mods/board-tabs/roles.js";

const roles = rolesByTerminal([{ address: "t1", labels: { pickup: "manager" } }, { id: "t2", labels: ["pickup=reviewer", "x=1"] },
  { address: "t3", labels: { pickup: "yes" } }, { address: "t4", labels: { pickup: "" } }, { address: "t5" }]);
assert.deepEqual([...roles], [["t1", "manager"], ["t2", "reviewer"], ["t3", "pool"]]);
const panes = [["a", "t1"], ["b", "t2"], ["c", "t3"], ["d", "t4"], ["e", null], ["split", "t3"], ["split", "t2"]].map(([tab, terminal]) => ({ tab, terminal }));
assert.deepEqual(["a", "b", "c", "d", "e", "split", "gone"].map((t) => tabRole(t, panes, roles)), ["manager", "reviewer", "pool", null, null, "reviewer", null]);
for (const c of Object.values(ROLE_COLOR)) assert.ok(Object.values(c).every((v) => /^#[0-9a-f]{6}$/.test(v)));
console.log("tabcolour ok");
