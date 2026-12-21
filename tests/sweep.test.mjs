import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { ageMinutes, readyTabs, planTabSweep, staleFinished, sweepFinished } from "../herdr/mods/taskboard/sweep.js";

const MIN = 60000;
assert.equal(ageMinutes("12", 5), 12);
for (const v of [null, undefined, "", true, 0, -1, 1.5, "oops", Infinity, 43201]) assert.equal(ageMinutes(v, 5), 5);
const tabs = ["empty", "gone", "live", "page", "mixed", "shown", "selected", "unknown"]
  .map((id) => ({ id, panes: id === "empty" ? 0 : id === "mixed" ? 2 : 1, active: id === "selected" }));
const panes = [
  { tab: "gone", terminal: "t1" }, { tab: "live", terminal: "t2" },
  { tab: "page", mod: "file-editor" }, { tab: "mixed", mod: "agent-usage" },
  { tab: "mixed", terminal: "t1" }, { tab: "shown", terminal: "t1" },
  { tab: "selected", terminal: "t1" },
];
const live = new Set(["t2"]);
const plan = (records, now, ps = panes, ts = tabs) => planTabSweep(ts, ps, live, records, now, 5 * MIN, "shown");
const first = plan({}, 0);
assert.deepEqual(first, { toClose: [], records: { empty: 0, gone: 0 } });
assert.deepEqual(plan(first.records, 5 * MIN - 1).toClose, []);
assert.deepEqual(plan(first.records, 5 * MIN).toClose, ["empty", "gone"]);
assert.deepEqual(first.records, { empty: 0, gone: 0 }); // input not mutated
assert.deepEqual(plan(first.records, 6 * MIN, panes, tabs.filter((t) => t.id !== "empty")).records, { gone: 0 });
live.add("t1");
assert.deepEqual(plan(first.records, 6 * MIN).records, { empty: 0 });
live.delete("t1");
assert.equal(plan({ gone: 99 * MIN }, 7 * MIN).records.gone, 7 * MIN);
assert.deepEqual(plan(first.records, 6 * MIN, panes, tabs.map((t) => ({ ...t, active: true }))).toClose, []);
const selected = plan(first.records, 6 * MIN, panes, tabs.map((t) => ({ ...t, active: t.id === "gone" })));
assert.equal(selected.records.gone, undefined);
assert.equal(plan(selected.records, 7 * MIN).records.gone, 7 * MIN);
assert.equal(plan(first.records, 6 * MIN, [...panes, { tab: "empty", mod: "file-editor" }],
  tabs.map((t) => ({ ...t, panes: t.id === "empty" ? 1 : t.panes }))).records.empty, undefined);
assert.deepEqual(planTabSweep([], [], live, first.records, 6 * MIN, MIN), { toClose: [], records: {} });

const detail = (address, state, finished_ms) => ({ address, state, finished_ms });
assert.deepEqual(staleFinished([
  detail("t1", "finished", 0), detail("t2", "live", 0), detail("t3", "finished", MIN),
  detail("t4", "finished", null), detail("t5", "finished", NaN), detail("t6", "finished", -1),
  detail("t7", "finished", 10 * MIN),
], 5 * MIN, 5 * MIN), ["t1"]);

const calls = [];
const result = (obj) => ({ code: 0, stdout: JSON.stringify(obj), stderr: "" });
const fake = async (args) => {
  calls.push(args);
  if (args[0] === "ls") return result({ terminals: [
    { address: "t1", state: "finished" }, { address: "t2", state: "live", status: "done" },
    { address: "t3", state: "finished" }, { address: "t4", state: "finished" },
    { address: "t5", state: "finished" }, { address: "t6", state: "finished" },
  ] });
  if (args[0] === "get") return result(detail(args[2], args[2] === "t4" ? "live" : "finished", args[2] === "t3" ? 5 * MIN : 0));
  if (args[0] === "rm") return result({ removed: args[1] });
  assert.fail("unexpected hc call");
};
assert.deepEqual(await sweepFinished(fake, 5 * MIN, 5 * MIN, () => new Set(["t5"])), ["t1", "t6"]);
assert.deepEqual(calls.filter((a) => a[0] === "rm"), [["rm", "t1"], ["rm", "t6"]]);
assert.ok(!calls.some((a) => a.includes("t2") || a.includes("t5") || a[0] === "kill"));
await assert.rejects(sweepFinished(async () => ({ code: 1, stderr: "failed" }), MIN, MIN, () => new Set()), /failed/);
await assert.rejects(sweepFinished(async () => result({}), MIN, MIN, () => new Set()), /lacks terminals/);
await assert.rejects(sweepFinished(async (args) => {
  if (args[0] === "ls") return result({ terminals: [detail("t1", "finished", 0)] });
  if (args[0] === "get") return result(detail("t1", "finished", 0));
  return { code: 1, stderr: "terminal became live" };
}, MIN, MIN, () => new Set()), /became live/);
// A tab/peek opened during get protects that history before rm.
let protectedNow = false;
assert.deepEqual(await sweepFinished(async (args) => {
  if (args[0] === "ls") return result({ terminals: [detail("t1", "finished", 0)] });
  protectedNow = true;
  assert.equal(args[0], "get");
  return result(detail("t1", "finished", 0));
}, MIN, MIN, () => new Set(protectedNow ? ["t1"] : [])), []);
// Offline/reconnecting/unknown layouts never count as empty, even with expired clocks.
const spaceList = [null, "remote", "loading", "missing"].map((machine, i) => ({
  machine, tabs: [{ id: `tab${i}`, panes: 0 }],
}));
const machineList = [{ name: null, layout: "ready" }, { name: "remote", layout: "unavailable" },
  { name: "loading", layout: "loading" }];
const readyPlan = (ms, records, now) => planTabSweep(readyTabs(spaceList, ms), [], new Set(), records, now, MIN);
assert.deepEqual(readyPlan(machineList, { tab0: 0, tab1: 0, tab2: 0, tab3: 0 }, MIN), {
  toClose: ["tab0"], records: { tab0: 0 },
});
assert.deepEqual(readyTabs(spaceList, []), []);
assert.deepEqual(readyTabs(spaceList, undefined), []);
const reconnected = [...machineList, { name: "missing", layout: "ready" }]
  .map((m) => ({ ...m, layout: "ready" }));
const recovered = readyPlan(reconnected, { tab0: 0 }, 2 * MIN);
assert.equal(recovered.records.tab1, 2 * MIN);
assert.deepEqual(recovered.toClose, ["tab0"]);
assert.deepEqual(readyPlan(reconnected, recovered.records, 3 * MIN).toClose, ["tab0", "tab1", "tab2", "tab3"]);

// Exercise the actual strip method: readiness is checked again before tab.close.
const main = readFileSync(new URL("../herdr/mods/taskboard/main.js", import.meta.url), "utf8");
assert.match(main, /import \{[^}]*\bmachines\b[^}]*\} from "herdr"/);
const method = main.slice(main.indexOf("  sweep(cx) {"), main.indexOf("\n  count(key)"));
let snapshot = 0;
let disconnectOnRecheck = true;
const closed = [];
let saved;
const strip = runInNewContext(`({ ${method} })`, {
  checking: () => false, shared: () => ({ tab0: 0, tab1: 0 }),
  setShared: (_key, value) => { saved = value; }, Date: { now: () => MIN },
  spaces: () => spaceList, machines: () => !disconnectOnRecheck || ++snapshot === 1
    ? [{ name: null, layout: "ready" }] : [], panes: () => [], terminals: () => [],
  focused: () => null, readyTabs, planTabSweep, run: (_cmd, value) => closed.push(value.id),
});
strip.cfg = { tabSweepMinutes: 1 };
strip.sweeping = true; // no real hc or spawned work
strip.sweep({});
assert.deepEqual(closed, []);
assert.equal(saved.tab0, 0);
assert.equal(saved.tab1, undefined);
disconnectOnRecheck = false;
strip.sweep({});
assert.deepEqual(closed, ["tab0"]);

// A failed get, invalid JSON, failed rm or thrown runner must not starve later records.
const failureCalls = [];
await assert.rejects(sweepFinished(async (args) => {
  failureCalls.push(args);
  if (args[0] === "ls") return result({ terminals: ["t1", "t2", "t3", "t4", "t5"]
    .map((address) => detail(address, "finished", 0)) });
  if (args[0] === "get") {
    if (args[2] === "t1") return { code: 1, stderr: "read failed" };
    if (args[2] === "t2") return { code: 0, stdout: "not json" };
    return result(detail(args[2], "finished", 0));
  }
  if (args[1] === "t3") return { code: 1, stderr: "remove failed" };
  if (args[1] === "t4") throw new Error("runner failed");
  return result({ removed: args[1] });
}, MIN, MIN, () => new Set()), (error) => {
  assert.match(error.message, /t1 \(get\): read failed/);
  assert.match(error.message, /t2 \(get\):/);
  assert.match(error.message, /t3 \(rm\): remove failed/);
  assert.match(error.message, /t4 \(rm\): runner failed/);
  assert.deepEqual(failureCalls.filter((args) => args[0] === "rm"), [["rm", "t3"], ["rm", "t4"], ["rm", "t5"]]);
  return true;
});
console.log("sweep.test.mjs ok");
