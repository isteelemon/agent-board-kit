// Tests the agents' order on the agent line and in the tab bar (herdr/mods/taskboard/order.js).
// Run: node tests/order.test.mjs
import assert from "node:assert/strict";
import { byRole, planTabOrder } from "../herdr/mods/taskboard/order.js";

const A = (address, role, tab = address) => ({ address, role, tab });
const ids = (l) => l.map((a) => a.address).join(" ");
assert.equal(ids(byRole([A("p1", "pool"), A("x", null), A("m", "manager"), A("p2", "pool"), A("r", "reviewer")])), "m r p1 p2 x");

const space = (...tabs) => ({ tabs: tabs.map((id) => ({ id })) });
const after = (s, moves) => { // what tab.move does: take the tab out, put it at its new place
  const t = s.tabs.map((x) => x.id);
  for (const m of moves) { t.splice(t.indexOf(m.tab), 1); t.splice(m.index - 1, 0, m.tab); }
  return t.join(" ");
};
const agents = [A("m", "manager"), A("r", "reviewer"), A("p1", "pool"), A("p2", "pool"), A("off", null)];
const check = (want, ...tabs) => { const s = space(...tabs); assert.equal(after(s, planTabOrder([s], agents)), want); };
check("usage m r p1 p2", "usage", "m", "p1", "r", "p2"); // a reviewer opened late
check("usage m notes r off p1 p2", "usage", "p1", "notes", "p2", "off", "r", "m"); // other tabs keep their places
check("m r p2 p1", "p2", "r", "p1", "m"); // pool order kept
assert.deepEqual(planTabOrder([space("usage", "m", "r", "p1", "p2", "notes")], agents), []); // in order: no moves
assert.deepEqual(planTabOrder([space("p1"), space("m")], agents), []); // never across spaces
assert.deepEqual(planTabOrder([], agents), []);
assert.deepEqual(planTabOrder([space("t1", "t2")], [A("p", "pool", "t1"), A("p3", "pool", "t2"), A("m", "manager", "t2")]), [{ tab: "t2", index: 1 }]); // split tab
console.log("order ok");
