// Tests who may get a released task on the board (herdr/mods/taskboard/release.js, TASK-83).
// Run: node tests/release.test.mjs   (no Node on PATH: ELECTRON_RUN_AS_NODE=1 "<VS Code>/Code.exe" tests/release.test.mjs)
import assert from "node:assert/strict";
import { releasedBy, mayGet, agentsFor, agentWithWork, clearMarks, isRestarting } from "../herdr/mods/taskboard/release.js";

const t1 = { id: "TASK-1", labels: ["follow-up", "released-t2j"] };
const t2 = { id: "TASK-2", labels: ["released-T2J", "released-t5"] };
const t3 = { id: "TASK-3", labels: [] };
const w = (address) => ({ address, labels: {} });
const ids = (l) => l.map((a) => a.address);

// the marks claim.py --release writes (compared lowercase, as claim.py does)
assert.deepEqual(releasedBy(t1), ["t2j"]);
assert.deepEqual(releasedBy(t2), ["t2j", "t5"]);
assert.deepEqual(releasedBy(t3), []);
assert.deepEqual(releasedBy({ id: "TASK-9" }), []);
assert.equal(mayGet(t1, "t2j"), false);
assert.equal(mayGet(t1, "T2J"), false);
assert.equal(mayGet(t1, "t7"), true);

// the loop of TASK-75: the releaser is the only free worker -> nobody is asked, the task waits
assert.equal(agentWithWork([w("t2j")], [t1]), null);
// ... another free worker gets it, even when the releaser comes first in the list
assert.equal(agentWithWork([w("t2j"), w("t7")], [t1]).address, "t7");
// ... the releaser still gets other work
assert.equal(agentWithWork([w("t2j")], [t1, t3]).address, "t2j");
assert.equal(agentWithWork([], [t3]), null);
assert.equal(agentWithWork([w("t2j")], []), null);

// a hand-out by name: others first, the releaser last (still possible: the owner chose this task)
assert.deepEqual(ids(agentsFor([w("t2j"), w("t5"), w("t7")], t2)), ["t7", "t2j", "t5"]);
assert.deepEqual(ids(agentsFor([w("t2j")], t1)), ["t2j"]);
assert.deepEqual(ids(agentsFor([w("t2j"), w("t7")], undefined)), ["t2j", "t7"]);

// the owner's move into the ready column clears the marks, and only them
assert.deepEqual(clearMarks(t1), ["--remove-label", "released-t2j"]);
assert.deepEqual(clearMarks(t2), ["--remove-label", "released-T2J,released-t5"]);
assert.deepEqual(clearMarks(t3), []);

// TASK-68: an agent marked in the shared taskboard.handingOut record is excluded from a hand-out run by the
// other Taskboard instance (strip vs. board), while its restart or send is still in flight
assert.equal(isRestarting("t2j", { t2j: 123 }), true);
assert.equal(isRestarting("t2j", { t5: 123 }), false);
assert.equal(isRestarting("t2j", {}), false);
assert.equal(isRestarting("t2j", null), false);
assert.equal(isRestarting("t2j", undefined), false);

console.log("ok");
