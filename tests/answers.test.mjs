import assert from "node:assert";
import { answersOnly, firstPid } from "../herdr/mods/transcript/parse.js";

const items = [
  { kind: "prompt", id: "p1", text: "q1" },
  { kind: "thinking", id: "t1", text: "x" },
  { kind: "text", id: "a1", text: "working on it" },
  { kind: "tool", id: "k1", name: "Bash" },
  { kind: "text", id: "a2", text: "final 1" },
  { kind: "command", id: "c1", text: "/x" },
  { kind: "prompt", id: "p2", text: "q2" },
  { kind: "tool", id: "k2", name: "Bash" },
  { kind: "prompt", id: "p3", text: "q3" },
  { kind: "text", id: "a3", text: "final 3" },
];
assert.deepStrictEqual(answersOnly(items).map((i) => i.id), ["p1", "a2", "p2", "p3", "a3"]);
assert.deepStrictEqual(answersOnly([]), []);
// Claude's pid from the child-process lookup (transcript main.js claudePid)
assert.strictEqual(firstPid("23040\r\n"), 23040);
assert.strictEqual(firstPid("23040\r\n23100\r\n"), 23040);
assert.strictEqual(firstPid(""), null);
assert.strictEqual(firstPid(undefined), null);
assert.strictEqual(firstPid("0"), null);
console.log("answers ok");
