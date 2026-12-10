// Tests for herdr/mods/usage-clock/usage.js: node tests/usage.test.mjs
import assert from "node:assert/strict";
import { parseUsage, usageView, levelOf } from "../herdr/mods/usage-clock/usage.js";

const now = Date.UTC(2026, 11, 10, 10, 0, 0), s = now / 1000;
const mk = (written, five, seven, fiveReset = s + 3600, sevenReset = s + 86400) => JSON.stringify({
  written_at: written, five_hour: { used_percentage: five, resets_at: fiveReset }, seven_day: { used_percentage: seven, resets_at: sevenReset } });

let v = usageView(parseUsage(mk(s - 10, 30, 12.4)), now);
assert.equal(v.pct, 30); assert.equal(v.week, 12); assert.equal(v.stale, false); assert.equal(v.color, "#5fae6b");
assert.match(v.shift, /^\d\d:\d\d$/);
assert.deepEqual([49, 50, 79, 80].map(levelOf), ["green", "yellow", "yellow", "red"]);
v = usageView(parseUsage(mk(s - 600, 30, 12)), now); // stale: greyed with the write time
assert.equal(v.stale, true); assert.equal(v.color, "#7d8ba0"); assert.match(v.asOf, /^\d\d:\d\d$/);
v = usageView(parseUsage(mk(s - 20000, 30, 12, s - 100)), now); // 5h window passed: dash
assert.equal(v.pct, null); assert.equal(v.shift, "–"); assert.equal(v.week, 12);
assert.equal(usageView(parseUsage("not json"), now).has, false);
assert.equal(usageView(parseUsage("{}"), now).has, false);
console.log("ok");
