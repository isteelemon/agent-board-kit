// Tests the Waiting limit logic (herdr/mods/taskboard/waiting.js, TASK-95).
// Run: node tests/waiting.test.mjs   (no Node on PATH: ELECTRON_RUN_AS_NODE=1 "<VS Code>/Code.exe" tests/waiting.test.mjs)
import assert from "node:assert/strict";
import { parseLimit, effectiveLimit, planWaiting, dueNudges, markNudged, waitedText, nudgePrompt } from "../herdr/mods/taskboard/waiting.js";

const MIN = 60000;
const t = (id, status, who) => ({ id, status, assignees: who ? [`@${who}`] : [] });

// the input field
assert.equal(parseLimit("5"), 5);
assert.equal(parseLimit(" 12 "), 12);
for (const bad of ["", "0", "-3", "1.5", "abc", "99999", null, undefined]) assert.equal(parseLimit(bad), null, String(bad));
assert.equal(effectiveLimit("8", 5), 8);
assert.equal(effectiveLimit("x", 7), 7);
assert.equal(effectiveLimit(undefined, undefined), 5);

// the clock starts when first seen, is kept, and is dropped when the task leaves Waiting or loses its assignee
let rec = planWaiting([t("TASK-1", "Waiting", "t1")], {}, "Waiting", ["m"], 1000);
assert.deepEqual(rec, { "TASK-1": { agent: "t1", since: 1000 } });
rec = planWaiting([t("TASK-1", "Waiting", "t1")], rec, "Waiting", ["m"], 5000);
assert.equal(rec["TASK-1"].since, 1000);
assert.deepEqual(planWaiting([t("TASK-1", "In Progress", "t1")], rec, "Waiting", ["m"], 6000), {});
assert.deepEqual(planWaiting([t("TASK-1", "Waiting", null)], rec, "Waiting", ["m"], 6000), {});
// a new episode starts a new clock; a handover to another agent too
const again = planWaiting([t("TASK-1", "Waiting", "t1")], {}, "Waiting", [], 9000);
assert.equal(again["TASK-1"].since, 9000);
assert.equal(planWaiting([t("TASK-1", "Waiting", "t2")], rec, "Waiting", [], 7000)["TASK-1"].since, 7000);
// the manager's task and other statuses are not tracked
assert.deepEqual(planWaiting([t("TASK-2", "Waiting", "m"), t("TASK-3", "To Do", "t1")], {}, "Waiting", ["M"], 1), {});

// the nudge: after the limit, once, only when the agent rests
const r0 = { "TASK-1": { agent: "t1", since: 0 } };
const ag = (status) => [{ address: "t1", status }];
assert.deepEqual(dueNudges(r0, ag("idle"), 5, 4 * MIN), []);
assert.deepEqual(dueNudges(r0, ag("idle"), 5, 5 * MIN), [{ id: "TASK-1", agent: "t1" }]);
assert.deepEqual(dueNudges(r0, ag("done"), 5, 6 * MIN).length, 1);
assert.deepEqual(dueNudges(r0, ag("working"), 5, 6 * MIN), []);
assert.deepEqual(dueNudges(r0, ag("blocked"), 5, 6 * MIN), []);
assert.deepEqual(dueNudges(r0, [], 5, 6 * MIN), []);
const sent = markNudged(r0, "TASK-1", 6 * MIN);
assert.deepEqual(dueNudges(sent, ag("idle"), 5, 60 * MIN), []);
assert.equal(markNudged(r0, "TASK-9", 1), r0);
// the nudged flag survives the next plan, and is gone with a new episode
assert.equal(planWaiting([t("TASK-1", "Waiting", "t1")], sent, "Waiting", [], 7 * MIN)["TASK-1"].nudged, 6 * MIN);

assert.equal(waitedText(0, 7 * MIN + 5), "waiting 7m");
assert.equal(waitedText(0, 65 * MIN), "waiting 1h 05m");
assert.equal(waitedText(10, 0), "waiting 0m");
const p = nudgePrompt("TASK-1", "Waiting", "t1");
assert.ok(p.includes("claim.py --agent t1 --park TASK-1") && !p.includes("\n"));
const p2 = nudgePrompt("TASK-1", "Waiting", "t1", "py -I B/tools/claim.py");
assert.ok(p2.includes("py -I B/tools/claim.py --agent t1 --park TASK-1"));
console.log("waiting.test.mjs ok");
