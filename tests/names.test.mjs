// Tests the tab names (herdr/mods/taskboard/names.js planTabNames, TASK-123).
// Run: node tests/names.test.mjs   (no Node on PATH: ELECTRON_RUN_AS_NODE=1 "<VS Code>/Code.exe" tests/names.test.mjs)
import assert from "node:assert/strict";
import { tabName, planTabNames } from "../herdr/mods/taskboard/names.js";

const tab = (id, name, named = false, panes = 1) => ({ id, name: named ? name : name ?? "1", named, panes });
const ag = (address, tabId, role, holds = null) => ({ address, tab: tabId, role, holds });

// the name
assert.equal(tabName("t1", "TASK-4", "pool"), "t1 · TASK-4");
assert.equal(tabName("t1", null, "reviewer"), "t1 · reviewer");
assert.equal(tabName("t1", null, null), null);

// unnamed tabs get the agent and its task, or its role
{
  const { renames, records } = planTabNames(
    [ag("t1", "A", "pool", "TASK-4"), ag("t2", "B", "manager")],
    [tab("A", "1"), tab("B", "2")], {});
  assert.deepEqual(renames, [{ tab: "A", name: "t1 · TASK-4" }, { tab: "B", name: "t2 · manager" }]);
  assert.deepEqual(records, { A: "t1 · TASK-4", B: "t2 · manager" });
}

// already right: nothing to do; the task changes: renamed
{
  const rec = { A: "t1 · TASK-4" };
  assert.deepEqual(planTabNames([ag("t1", "A", "pool", "TASK-4")], [tab("A", "t1 · TASK-4", true)], rec).renames, []);
  const next = planTabNames([ag("t1", "A", "pool", null)], [tab("A", "t1 · TASK-4", true)], rec);
  assert.deepEqual(next.renames, [{ tab: "A", name: "t1 · pool" }]);
  assert.deepEqual(next.records, { A: "t1 · pool" });
}

// a name given by hand wins, also over an older board name; the board's record goes
{
  const r = planTabNames([ag("t1", "A", "pool", "TASK-4")], [tab("A", "my tab", true)], { A: "t1 · pool" });
  assert.deepEqual(r, { renames: [], records: {} });
  assert.deepEqual(planTabNames([ag("t1", "A", "pool")], [tab("A", "mine", true)], {}).renames, []);
}

// cleared by hand (unnamed again): the board takes over
assert.deepEqual(planTabNames([ag("t1", "A", "pool")], [tab("A", "3")], {}).renames, [{ tab: "A", name: "t1 · pool" }]);

// no role and no task, agent gone, or two panes: the board's name goes, the number comes back
{
  const rec = { A: "t1 · pool", B: "t2 · pool", C: "t3 · pool" };
  const r = planTabNames([ag("t1", "A", null), ag("t3", "C", "pool"), ag("t4", "C", "pool")],
    [tab("A", "t1 · pool", true), tab("B", "t2 · pool", true), tab("C", "t3 · pool", true, 2)], rec);
  assert.deepEqual(r.renames, [{ tab: "A", name: "" }, { tab: "B", name: "" }, { tab: "C", name: "" }]);
  assert.deepEqual(r.records, {});
}

// a tab without an agent and without our name: untouched
assert.deepEqual(planTabNames([], [tab("A", "1")], {}), { renames: [], records: {} });

// layout not loaded: keep the records
assert.deepEqual(planTabNames([ag("t1", "A", "pool")], [], { A: "t1 · pool" }), { renames: [], records: { A: "t1 · pool" } });

// closed tabs drop out of the records
assert.deepEqual(planTabNames([], [tab("B", "2")], { A: "t1 · pool" }).records, {});

console.log("names.test.mjs: ok");
