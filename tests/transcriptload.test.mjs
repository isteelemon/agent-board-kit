// Exercise the answers view's actual load() without loading herdr's UI runtime.
// Run: node tests/transcriptload.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../herdr/mods/transcript/main.js", import.meta.url), "utf8");
const method = source.match(/  async load\(cx, jump\) \{[\s\S]*?\n  \}\n/);
assert.ok(method, "load() is present in main.js");

let read, probe;
const load = runInNewContext(`({${method[0]}}).load`, {
  readFile: () => read(),
  readTextFile: () => probe(),
  newTranscript: () => ({ consumed: 0, items: [] }),
  feed: (tx, text) => { const changed = text.length > tx.consumed; tx.consumed = text.length; return changed; },
});
let drawn = 0;
const cx = { notify: () => { drawn++; } };
const view = {
  path: "session.jsonl", error: null, tx: { consumed: 0, items: [] },
  atEnd: () => true, shownCount: () => 0, scroll: { scroll_to_item() {} },
};
const fail = () => Promise.reject(new Error("read failed"));

read = fail; probe = async () => null;
await load.call(view, cx, true);
assert.equal(view.error, null, "a transcript that does not exist yet is no error");
assert.equal(view.loading, false, "the next load can run");

probe = async () => "text";
await load.call(view, cx);
assert.match(view.error, /Could not read the transcript/, "an existing file that cannot be read is an error");
probe = fail;
await load.call(view, cx);
assert.match(view.error, /Could not read the transcript/, "a failing probe keeps the error");

read = async () => "";
drawn = 0;
await load.call(view, cx);
assert.equal(view.error, null, "a successful read clears the error");
assert.equal(drawn, 1, "and redraws even without new content");
await load.call(view, cx);
assert.equal(drawn, 1, "an unchanged transcript does not redraw");
console.log("transcriptload: ok");
