// Tests which cards are free to claim and the one Opus slot (herdr/mods/taskboard/slots.js, TASK-86).
// Run: node tests/slots.test.mjs
import assert from "node:assert/strict";
import { isIn, isHeld, isFree, hasLabel, opusTaken, waitsForOpus } from "../herdr/mods/taskboard/slots.js";

const cfg = { statuses: { ready: "Ready for Agent", in_progress: "In Progress", waiting: "Waiting", done: "Done" } };
const task = (o = {}) => ({ id: "TASK-1", status: "Ready for Agent", labels: [], assignees: [], ...o });

// isIn / isHeld
assert.equal(isIn(cfg, task(), "ready"), true);
assert.equal(isIn(cfg, task(), "done"), false);
assert.equal(isHeld(cfg, task({ status: "In Progress" })), true);
assert.equal(isHeld(cfg, task({ status: "Waiting" })), true);
assert.equal(isHeld(cfg, task()), false);

// hasLabel: exact, case-insensitive, tolerant of a missing list
assert.equal(hasLabel(task({ labels: ["Run-Opus"] }), "run-opus"), true);
assert.equal(hasLabel(task({ labels: ["run-opus-x"] }), "run-opus"), false);
assert.equal(hasLabel({ id: "T" }, "run-opus"), false);

// isFree
assert.equal(isFree(cfg, task()), true);
assert.equal(isFree(cfg, task({ status: "To Do" })), false);
assert.equal(isFree(cfg, task({ isReady: false })), false); // dependencies open
assert.equal(isFree(cfg, task({ isReady: true })), true);
assert.equal(isFree(cfg, task({ assignees: ["@a"] })), false);
assert.equal(isFree(cfg, task({ assignees: undefined })), true);
assert.equal(isFree(cfg, task({ labels: ["jira"] })), false); // story cards are never handed out (TASK-52)

// opusTaken: only an In Progress run-opus card holds the slot
const holder = task({ id: "TASK-2", status: "In Progress", labels: ["run-opus"], assignees: ["@a"] });
assert.equal(opusTaken(cfg, []), false);
assert.equal(opusTaken(cfg, [holder]), true);
assert.equal(opusTaken(cfg, [{ ...holder, status: "Waiting" }]), false);
assert.equal(opusTaken(cfg, [{ ...holder, status: "Done" }]), false);
assert.equal(opusTaken(cfg, [task({ status: "In Progress", labels: ["run-sonnet"] })]), false);
assert.equal(opusTaken(cfg, [task({ labels: ["run-opus"] })]), false); // only Ready

// waitsForOpus / isFree with the slot taken
const opusCard = task({ id: "TASK-3", labels: ["model-opus"] });
assert.equal(waitsForOpus(cfg, opusCard, [holder]), true);
assert.equal(waitsForOpus(cfg, opusCard, []), false);
assert.equal(waitsForOpus(cfg, task(), [holder]), false); // a Sonnet card never waits
assert.equal(isFree(cfg, opusCard, [holder, opusCard]), false);
assert.equal(isFree(cfg, opusCard, [opusCard]), true);
assert.equal(isFree(cfg, opusCard), true); // without the task list the slot is not checked
assert.equal(isFree(cfg, task(), [holder]), true);

console.log("slots.test.mjs: ok");
