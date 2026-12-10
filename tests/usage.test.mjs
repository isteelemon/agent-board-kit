// Tests for herdr/mods/office/usage.js: node tests/usage.test.mjs
import assert from "node:assert/strict";
import { parseUsage, usageView, levelOf, usageSpot, USAGE_SIZE, USAGE_WIDTH } from "../herdr/mods/office/usage.js";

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
// size: the dial at least double the TASK-64 dial (52), the neon sign at least 108 wide and 72 high
assert.ok(USAGE_SIZE.clock >= 104 && USAGE_SIZE.posterW >= 108 && USAGE_SIZE.h >= 72);
assert.equal(USAGE_WIDTH, USAGE_SIZE.clock + USAGE_SIZE.gap + USAGE_SIZE.posterW);
// place: the pair is centred between the wall edges, hidden when the wall is too narrow for the whole pair
assert.equal(usageSpot(0, USAGE_WIDTH - 1, 16), null);
const spot = usageSpot(100, 100 + USAGE_WIDTH + 40, 16);
assert.deepEqual(spot, { x: 120, y: 16, ...USAGE_SIZE });
console.log("ok");
