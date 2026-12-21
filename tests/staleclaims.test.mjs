import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { planStaleClaims, flagStaleClaims, STALE_CLAIM_MINUTES } from "../herdr/mods/taskboard/staleclaims.js";
import { ageMinutes } from "../herdr/mods/taskboard/sweep.js";

const MIN = 60000;
const task = (id, agent, status = "In Progress") => ({ id, status, assignees: [`@${agent}`] });
const tasks = [task("TASK-1", "t1"), task("TASK-2", "t2"), task("TASK-3", "t3"), task("TASK-4", "t1", "Waiting")];
const terminals = [{ address: "t1", state: "finished" }, { address: "t3", state: "live", status: "done" }];
const plan = (records, now, ts = tasks, terms = terminals) => planStaleClaims(ts, terms, records, "In Progress", now, 5 * MIN);
const first = plan({}, 0);
assert.deepEqual(Object.keys(first), ["TASK-1", "TASK-2"]);
assert.equal(first["TASK-1"].reason, "terminal finished");
assert.equal(first["TASK-2"].reason, "terminal missing from core snapshot");
assert.equal(plan(first, 5 * MIN - 1)["TASK-1"].flagged, false);
assert.equal(plan(first, 5 * MIN)["TASK-1"].flagged, true);
assert.equal(first["TASK-1"].flagged, false); // no input mutation
assert.deepEqual(plan(first, 5 * MIN, [], terminals), {});
assert.equal(plan(first, 5 * MIN, [task("TASK-1", "t2")])["TASK-1"].since, 5 * MIN);
assert.equal(plan(first, 5 * MIN, [task("TASK-1", "t1", "Agent Review")])["TASK-1"], undefined);
assert.equal(plan(first, 5 * MIN, tasks, [{ address: "t1", state: "live" }])["TASK-1"], undefined);
// Removal from the core after finishing preserves the same unavailability episode.
assert.equal(plan(first, 5 * MIN, tasks, [])["TASK-1"].since, 0);
assert.equal(plan({ "TASK-1": { agent: "t1", since: 99 * MIN } }, MIN)["TASK-1"].since, MIN);
assert.deepEqual(plan(first, MIN, [{ ...tasks[0], archived: true }, { ...tasks[1], assignees: ["@t1", "@t2"] }]), {});
for (const terms of [undefined, null, {}, [{ address: "t1" }], [null]])
  assert.throws(() => planStaleClaims(tasks, terms, first, "In Progress", MIN, 5 * MIN), /snapshot/);
const result = (obj) => ({ code: 0, stdout: JSON.stringify(obj) });
const hc = async (args) => { assert.deepEqual(args, ["ls", "--all", "--json"]); return result({ terminals }); };
const notes = [];
const append = async (id, note) => notes.push([id, note]);
const read = async (id) => tasks.find((t) => t.id === id);
const flagged = await flagStaleClaims(hc, read, append, tasks, first, "In Progress", 5 * MIN, 5 * MIN);
assert.equal(notes.length, 2);
assert.match(notes[0][1], /@t1: terminal finished.*grace 5 minutes/);
assert.match(notes[1][1], /@t2: terminal missing/);
assert.ok(notes.every(([, note]) => note.includes("status and assignee preserved")));
await flagStaleClaims(hc, read, append, tasks, flagged, "In Progress", 6 * MIN, 5 * MIN);
assert.equal(notes.length, 2); // one note per episode
const changed = await flagStaleClaims(hc, async (id) => task(id, "t3"), append, tasks, first, "In Progress", 5 * MIN, 5 * MIN);
assert.deepEqual(changed, {});
assert.equal(notes.length, 2);
await assert.rejects(flagStaleClaims(async () => ({ code: 1, stderr: "offline" }), read, append,
  tasks, first, "In Progress", 5 * MIN, MIN), /offline/);
await assert.rejects(flagStaleClaims(async () => result({}), read, append,
  tasks, first, "In Progress", 5 * MIN, MIN), /snapshot/);
let failed;
try {
  await flagStaleClaims(hc, read, async () => { throw new Error("note failed"); },
    tasks, first, "In Progress", 5 * MIN, MIN);
  assert.fail("append must fail");
} catch (e) { failed = e; }
assert.match(failed.message, /note failed/);
assert.equal(failed.records["TASK-1"].flagged, true);
const retried = await flagStaleClaims(hc, read, append, tasks, failed.records, "In Progress", 5 * MIN, MIN);
assert.equal(retried["TASK-1"].noted, true);
const recovered = plan(retried, 6 * MIN, tasks, [{ address: "t1", state: "live" }]);
assert.equal(recovered["TASK-1"], undefined);
const newEpisode = plan(recovered, 7 * MIN);
assert.equal(newEpisode["TASK-1"].since, 7 * MIN);
assert.equal(newEpisode["TASK-1"].noted, undefined);
assert.equal(first["TASK-1"].noted, undefined); // failed append can retry

// Exercise the strip's actual wiring, including failed core reads clearing shared clocks.
const main = readFileSync(new URL("../herdr/mods/taskboard/main.js", import.meta.url), "utf8");
const method = main.match(/  async trackStaleClaims\(\) \{[\s\S]*?(?=\n  \/\/ Waiting, minus story cards)/);
assert.ok(method);
let state = first;
let failCore = false;
const runtime = {
  checking: () => false, STALE_CLAIMS: "stale", Date,
  shared: () => state, setShared: (_key, value) => { state = value; },
  flagStaleClaims, hc: async () => failCore ? { code: 1, stderr: "offline" } : result({ terminals }),
  readCard: async (_cfg, id) => read(id), backlog: async () => {},
};
const strip = runInNewContext(`({${method[0]}})`, runtime);
strip.cfg = { statuses: { in_progress: "In Progress" }, staleClaimMinutes: 5 };
strip.tasks = tasks;
strip.say = () => {};
await strip.trackStaleClaims();
assert.equal(state["TASK-1"].flagged, true);
assert.equal(state["TASK-1"].noted, true);
assert.equal(strip.trackingClaims, false);
failCore = true;
await strip.trackStaleClaims();
assert.equal(state, null);
assert.equal(strip.trackingClaims, false);
assert.ok(main.includes('if (stale?.flagged && stale.agent === who) facts.push'));
// Actual optional config mapping: defaults, custom grace and invalid inputs.
const data = readFileSync(new URL("../herdr/mods/taskboard/data.js", import.meta.url), "utf8");
const mapping = data.match(/staleClaimMinutes: ([^\n]+),/);
assert.ok(mapping);
for (const [value, expected] of [[undefined, 5], [null, 5], [0, 5], ["oops", 5], [1.5, 5], [43201, 5], [12, 12], ["7", 7]]) {
  assert.equal(runInNewContext(mapping[1], { cfg: { stale_claim_minutes: value }, ageMinutes, STALE_CLAIM_MINUTES }), expected);
}
console.log("staleclaims.test.mjs ok");
